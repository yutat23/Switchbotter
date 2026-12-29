import { useEffect, useState, useSyncExternalStore } from "react";
import { api, isAccountError, isRecord, loadLocal, parseStatus, saveLocal, type Status } from "./api";
import { hasKnownState, hasStatus, type DeviceItem, type StatusEntry } from "./devices";
import { CACHE } from "./prefs";

export type StatusMap = Record<string, StatusEntry>;
const STALE_MS = 2 * 60_000;
const CHECK_MS = 4_000;
const RECHECK_MS = 8_000;
const PENDING_MS = CHECK_MS + RECHECK_MS + 2000;

/** 全体更新、個別更新、操作後の確認を同じ待ち行列で処理する。 */
export function limitConcurrency(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T,>(task: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((resolve) => queue.push(resolve));
    else active++;
    try {
      return await task();
    } finally {
      const next = queue.shift();
      if (next) next();
      else active--;
    }
  };
}

type Cached = { at: number; data?: Status; confirming?: boolean; pending?: boolean; operation?: string };

function cacheEntries(): Record<string, Cached> {
  const cache = loadLocal<unknown>(CACHE.statuses, null);
  // 旧キャッシュの時刻は機器単位の鮮度を保証できないため、初回のみ再取得する。
  return isRecord(cache) && isRecord(cache.entries) ? cache.entries as Record<string, Cached> : {};
}

interface Pending {
  operation: string;
  patch?: Status;
  timer?: ReturnType<typeof setTimeout>;
  final: boolean;
}

function matches(data: Status, patch: Status) {
  // サーモスタットの ON 後にモードが返れば楽観表示の null を置き換える。
  if (patch.mode === null && patch.power === "on") return typeof data.mode === "number" && data.mode !== 2;
  return Object.entries(patch).every(([key, value]) => data[key] === value);
}

/** 同じ機器の重複取得をまとめ、操作や非表示より前に始まった応答は破棄する。 */
export class StatusStore {
  private entries: StatusMap = {};
  private devices = new Map<string, DeviceItem>();
  private requests = new Map<string, Promise<void>>();
  private pending = new Map<string, Pending>();
  private remote = new Map<string, { operation: string; timer: ReturnType<typeof setTimeout> }>();
  private listeners = new Set<() => void>();
  private schedule = limitConcurrency(3);
  private staged = new Map<string, Cached>();
  private flushTimer?: ReturnType<typeof setTimeout>;

  constructor(private fetchStatus = api.getStatus, private delays = { check: CHECK_MS, recheck: RECHECK_MS }) {}

  snapshot = () => this.entries;
  hasDevice = (id: string) => this.devices.has(id);
  hasWork = () => this.requests.size + this.pending.size + this.remote.size + this.staged.size > 0;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(changes: StatusMap) {
    this.entries = { ...this.entries, ...changes };
    this.listeners.forEach((f) => f());
  }

  private cancel(id: string) {
    this.requests.delete(id);
    if (this.staged.delete(id) && !this.staged.size) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    clearTimeout(this.pending.get(id)?.timer);
    this.pending.delete(id);
    clearTimeout(this.remote.get(id)?.timer);
    this.remote.delete(id);
  }

  setDevices(devices: DeviceItem[]) {
    this.devices = new Map(devices.filter(hasStatus).map((d) => [d.deviceId, d]));
    const removed = Object.keys(this.entries).filter((id) => !this.devices.has(id));
    if (!removed.length) return;
    this.entries = { ...this.entries };
    for (const id of removed) {
      this.cancel(id);
      delete this.entries[id];
    }
    this.listeners.forEach((f) => f());
  }

  reset = () => this.setDevices([]);

  /** ほかのウィンドウが更新した項目だけ取り込む。期限切れ・未取得の ID を返す。 */
  syncCache = (now = Date.now(), reopening = true) => {
    const cache = cacheEntries();
    const changes: StatusMap = {};
    const stale: string[] = [];
    for (const [id, d] of this.devices) {
      const saved = cache[id];
      const operation = saved?.pending && typeof saved.operation === "string" ? saved.operation : undefined;
      const own = this.pending.get(id);
      const other = this.remote.get(id);
      // 操作の確認は送信した側だけが行う。通常の更新では確認待ちを解除しない。
      if (own && (!operation || own.operation === operation)) continue;
      if (this.requests.has(id) && !operation) continue;
      const age = Number.isFinite(saved?.at) ? now - saved.at : Infinity;
      if (!isRecord(saved) || age < 0 || (saved.confirming && !operation)
        || (saved.pending && !operation) || age >= (operation ? PENDING_MS : STALE_MS)) {
        stale.push(id);
        if (reopening && this.entries[id]) {
          this.cancel(id);
          changes[id] = {};
        }
        continue;
      }
      const current = this.entries[id];
      if (current?.at != null && current.at >= saved.at && other?.operation === operation) {
        if (!saved.data) stale.push(id);
        continue;
      }
      this.cancel(id);
      if (operation) {
        // 相手のウィンドウが終了した場合も「確認中」のままにしない。
        const timer = setTimeout(() => {
          if (this.remote.get(id)?.timer !== timer) return;
          this.remote.delete(id);
          this.update({ [id]: { error: { code: "statusUnavailable" } } });
        }, PENDING_MS - age);
        this.remote.set(id, { operation, timer });
      }
      try {
        const data = parseStatus(id, saved.data);
        if (!hasKnownState(d, data)) throw { code: "invalidResponse" };
        changes[id] = { data, at: saved.at, confirming: saved.confirming === true };
      } catch {
        stale.push(id);
        changes[id] = { at: saved.at, error: { code: "statusUnavailable" } };
      }
    }
    if (Object.keys(changes).length) this.update(changes);
    return stale;
  };

  /** 短時間に届いた状態を一度の保存と再描画にまとめる。操作結果は即時に共有する。 */
  private flush = (immediateId?: string) => {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    if (!this.staged.size) return;
    const entries = cacheEntries();
    const now = Date.now();
    let sync = false;
    let changed = false;
    for (const [id, next] of this.staged) {
      const saved = entries[id];
      // 保存を待っている間に別の画面が得た新しい状態や確認待ちの操作を保護する。
      if (id !== immediateId && Number.isFinite(saved?.at) && now >= saved.at
        && (saved.at > next.at || (saved.pending && saved.operation && now - saved.at < PENDING_MS))) {
        sync = true;
        continue;
      }
      entries[id] = next;
      changed = true;
    }
    this.staged.clear();
    if (changed) saveLocal(CACHE.statuses, { entries });
    if (sync) this.syncCache(now, false);
    this.listeners.forEach((f) => f());
  };

  private commit(id: string, entry: StatusEntry, batch = false) {
    const at = Date.now();
    const operation = this.pending.get(id)?.operation;
    this.entries = { ...this.entries, [id]: { ...entry, at } };
    // エラー詳細は保存せず、失敗した機器は次に開いたときに再取得する。
    this.staged.set(id, { at, data: entry.data, confirming: entry.confirming, pending: !!operation, operation });
    if (batch) this.flushTimer ??= setTimeout(this.flush, 16);
    else this.flush(id);
  }

  refresh = async (ids: string[]) => {
    const changes: StatusMap = {};
    const jobs: Promise<void>[] = [];
    let accountError: unknown;
    for (const id of new Set(ids)) {
      if (!this.devices.has(id) || this.remote.has(id)) continue;
      const running = this.requests.get(id);
      if (running) {
        jobs.push(running);
        continue;
      }
      changes[id] = { ...this.entries[id], loading: true };
      // 先に requests に登録し、待機中に取り消されたものは API を呼ばない。
      const job = Promise.resolve().then(() => this.schedule(async () => {
        if (this.requests.get(id) !== job) return;
        try {
          if (accountError) throw accountError;
          const data = await this.fetchStatus(id);
          if (this.requests.get(id) !== job) return;
          if (!hasKnownState(this.devices.get(id)!, data)) throw { code: "invalidResponse" };
          const pending = this.pending.get(id);
          if (pending?.patch && !pending.final && !matches(data, pending.patch)) {
            this.reflect(id, data, pending.patch);
          } else {
            this.cancel(id);
            this.commit(id, { data }, !pending);
          }
        } catch (error) {
          if (this.requests.get(id) !== job) return;
          if (isAccountError(error)) accountError = error;
          const pending = this.pending.get(id);
          if (pending && (!pending.patch || pending.final)) this.cancel(id);
          this.commit(id, { error: error ?? { code: "statusUnavailable" } }, !pending);
        } finally {
          if (this.requests.get(id) === job) this.requests.delete(id);
        }
      }));
      this.requests.set(id, job);
      jobs.push(job);
    }
    if (jobs.length) {
      if (Object.keys(changes).length) this.update(changes);
      await Promise.all(jobs);
      this.flush();
    }
  };

  private reflect(id: string, data: Status, patch: Status) {
    // 送信成功は施錠完了を意味しない。クラウドから確認が取れるまで操作を止める。
    this.commit(id, "lockState" in patch ? { data, confirming: true } : { data: { ...data, ...patch } });
  }

  afterCommand = (id: string, patch?: Status) => {
    if (!this.devices.has(id)) return;
    const prev = this.pending.get(id)?.patch;
    this.cancel(id);
    const operation = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const pending: Pending = { operation, patch: patch && { ...prev, ...patch }, final: false };
    this.pending.set(id, pending);
    if (pending.patch) this.reflect(id, this.entries[id]?.data ?? {}, pending.patch);
    else this.commit(id, { ...this.entries[id], loading: false });
    pending.timer = setTimeout(async () => {
      if (this.pending.get(id) !== pending) return;
      await this.refresh([id]);
      if (this.pending.get(id) !== pending) return;
      if (!pending.patch) return this.cancel(id);
      pending.timer = setTimeout(async () => {
        if (this.pending.get(id) !== pending) return;
        pending.final = true;
        await this.refresh([id]);
        if (this.pending.get(id) === pending) this.cancel(id);
      }, this.delays.recheck);
    }, this.delays.check);
  };
}

export function useDeviceStatus({ reloadOnShow = false } = {}) {
  const [store] = useState(() => new StatusStore());
  const statuses = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key !== CACHE.statuses || !e.newValue) return;
      // パネルは開くたびに読み直す。非表示中は進行中の取得・操作がある場合だけ同期する。
      if (reloadOnShow && document.hidden && !store.hasWork()) return;
      store.syncCache(Date.now(), false);
    };
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
      store.reset();
    };
  }, [store, reloadOnShow]);
  return { store, statuses };
}
