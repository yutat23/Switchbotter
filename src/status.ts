import { useEffect, useState, useSyncExternalStore } from "react";
import { api, isAccountError, isRecord, loadLocal, parseStatus, saveLocal, type Status } from "./api";
import { hasKnownState, hasStatus, type DeviceItem, type StatusEntry } from "./devices";
import { CACHE } from "./prefs";
import { limitConcurrency } from "./queue";

export type StatusMap = Record<string, StatusEntry>;
const STALE_MS = 2 * 60_000;
const CHECK_MS = 4_000;
const RECHECK_MS = 8_000;
// 施錠・解錠はクラウドへの反映が遅れることがあるため、古い状態が返る間は間隔を延ばして確認を続ける。
const LOCK_RECHECKS_MS = [RECHECK_MS, 15_000, 30_000];
// 確認のたびに共有時刻を更新する。次の確認の応答が遅い場合も、相手のウィンドウで先に操作可能にしない。
const PENDING_MS = Math.max(CHECK_MS + RECHECK_MS, ...LOCK_RECHECKS_MS) + 2 * 15_000 + 2_000;

type Cached = Pick<StatusEntry, "data" | "confirming" | "lockMismatch"> & { at: number; pending?: boolean; operation?: string };

const sceneTarget = (d: DeviceItem) => !["sensor", "meter", "hub", "other"].includes(d.kind);

function lastScene(now: number) {
  const at = loadLocal(CACHE.lastScene, 0);
  return Number.isSafeInteger(at) && at > 0 && at <= now ? at : 0;
}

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
  /** 操作後に新しく報告された詰まり。確認を続ける間も表示する。 */
  jammed?: boolean;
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
  private sceneTimer?: ReturnType<typeof setTimeout>;
  private sceneAt = 0;
  private sceneTargets = new Set<string>();

  constructor(private fetchStatus = api.getStatus, private delays = {
    check: CHECK_MS, rechecks: [RECHECK_MS], lockRechecks: LOCK_RECHECKS_MS,
  }) {}

  snapshot = () => this.entries;
  hasDevice = (id: string) => this.devices.has(id);
  hasWork = () => this.requests.size + this.pending.size + this.remote.size + this.staged.size + this.sceneTargets.size > 0;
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
    this.sceneTargets.delete(id);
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
    const previous = this.devices;
    this.devices = new Map(devices.filter(hasStatus).map((d) => [d.deviceId, d]));
    const removed = Object.keys(this.entries).filter((id) =>
      !this.devices.has(id) || this.devices.get(id)?.deviceType !== previous.get(id)?.deviceType);
    if (!removed.length) return;
    this.entries = { ...this.entries };
    for (const id of removed) {
      this.cancel(id);
      delete this.entries[id];
    }
    this.listeners.forEach((f) => f());
  }

  reset = () => {
    clearTimeout(this.sceneTimer);
    this.sceneAt = 0;
    this.sceneTargets.clear();
    this.setDevices([]);
  };

  afterScene = () => {
    const at = Date.now();
    saveLocal(CACHE.lastScene, at);
    this.followScene(at, at);
  };

  /** シーンの操作対象は取得できないため、操作できる実機だけを一度確認する。 */
  followScene(at: number, now = Date.now()) {
    if (!this.devices.size || !Number.isSafeInteger(at) || at <= 0 || at > now
      || (at <= this.sceneAt && this.sceneAt <= now)) return;
    this.sceneAt = at;
    clearTimeout(this.sceneTimer);
    const changes: StatusMap = {};
    const delay = Math.max(0, at + this.delays.check - now);
    for (const [id, d] of this.devices) {
      // シーンより古い個別操作の確認はシーン後の読み取りにまとめる。
      // シーン実行後の操作は、後からシーン通知が届いても取り消さない。
      const verifying = this.pending.has(id) || this.remote.has(id);
      if (!sceneTarget(d) || (this.entries[id]?.at ?? 0) >= at + (verifying ? 0 : this.delays.check)) continue;
      // 自分が送った施錠・解錠の確認は打ち切らず、シーンの実行時刻から確認し直す。
      const patch = this.pending.get(id)?.patch;
      if (patch?.lockState) {
        this.afterCommand(id, patch, delay);
        continue;
      }
      this.cancel(id);
      this.sceneTargets.add(id);
      // 直前の施錠状態を確定表示しない。シーン前に始まった取得も取り消す。
      changes[id] = { loading: true, confirming: d.kind === "lock" };
    }
    if (!this.sceneTargets.size) return;
    this.update(changes);
    this.sceneTimer = setTimeout(() => {
      const ids = [...this.sceneTargets];
      this.sceneTargets.clear();
      void this.refresh(ids);
    }, delay);
  }

  /** ほかのウィンドウが更新した項目だけ取り込む。期限切れ・未取得の ID を返す。 */
  syncCache = (now = Date.now(), reopening = true) => {
    const scene = lastScene(now);
    if (reopening && now - scene < this.delays.check) this.followScene(scene, now);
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
      const beforeScene = scene > 0 && sceneTarget(d)
        && saved?.at < scene + (operation ? 0 : this.delays.check);
      if (this.sceneTargets.has(id) && (beforeScene || !saved)) continue;
      if (!isRecord(saved) || age < 0 || (saved.confirming && !operation)
        || beforeScene || (saved.pending && !operation) || age >= (operation ? PENDING_MS : STALE_MS)) {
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
        changes[id] = { data, at: saved.at, confirming: saved.confirming === true || (!!operation && d.kind === "lock" && !saved.lockMismatch),
          lockMismatch: saved.lockMismatch === true };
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
    const scene = lastScene(now);
    let sync = false;
    let changed = false;
    for (const [id, next] of this.staged) {
      const saved = entries[id];
      // 保存を待っている間に別の画面が得た新しい状態や確認待ちの操作を保護する。
      const pending = saved?.pending && saved.operation && saved.at >= scene && now - saved.at < PENDING_MS;
      if (id !== immediateId && Number.isFinite(saved?.at) && now >= saved.at && (saved.at > next.at || pending)) {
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
    this.staged.set(id, { at, data: entry.data, confirming: entry.confirming, lockMismatch: entry.lockMismatch, pending: !!operation, operation });
    if (batch) this.flushTimer ??= setTimeout(this.flush, 16);
    else this.flush(id);
  }

  refresh = async (ids: string[]) => {
    const changes: StatusMap = {};
    const jobs: Promise<void>[] = [];
    let accountError: unknown;
    for (const id of new Set(ids)) {
      if (!this.devices.has(id) || this.remote.has(id) || this.sceneTargets.has(id)) continue;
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
          const before = this.entries[id]?.data?.lockState;
          if (pending?.patch?.lockState && data.lockState === "jammed" && before && before !== "jammed") pending.jammed = true;
          if (pending?.patch && !pending.final && !matches(data, pending.patch)) {
            this.reflect(id, data, pending.patch);
          } else {
            this.cancel(id);
            const mismatch = pending?.patch?.lockState && !matches(data, pending.patch);
            this.commit(id, mismatch ? { data, lockMismatch: true } : { data }, !pending);
          }
        } catch (error) {
          if (this.requests.get(id) !== job) return;
          if (isAccountError(error)) accountError = error;
          const pending = this.pending.get(id);
          if (pending && (!pending.patch || pending.final || accountError)) this.cancel(id);
          else if (pending?.patch?.lockState) {
            // 途中で通信エラーになっても最後の確認が終わるまでロックを操作させない。
            this.reflect(id, this.entries[id]?.data ?? {}, pending.patch);
            return;
          }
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
    // 新しい詰まりはすぐに知らせ、操作し直せるようにする。前回の詰まりが遅れて届いた場合に備えて確認は続ける。
    const jammed = this.pending.get(id)?.jammed && data.lockState === "jammed";
    this.commit(id, jammed ? { data, lockMismatch: true }
      : "lockState" in patch ? { data, confirming: true } : { data: { ...data, ...patch } });
  }

  afterCommand = (id: string, patch?: Status, delay = this.delays.check) => {
    if (!this.devices.has(id)) return;
    const prev = this.pending.get(id)?.patch;
    this.cancel(id);
    const operation = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const pending: Pending = { operation, patch: patch && { ...prev, ...patch }, final: false };
    this.pending.set(id, pending);
    if (pending.patch) this.reflect(id, this.entries[id]?.data ?? {}, pending.patch);
    else this.commit(id, { ...this.entries[id], loading: false });
    const rechecks = !pending.patch ? [] : pending.patch.lockState ? this.delays.lockRechecks : this.delays.rechecks;
    const verify = (delay: number, rest: number[]) => {
      pending.timer = setTimeout(async () => {
        if (this.pending.get(id) !== pending) return;
        pending.final = !rest.length;
        await this.refresh([id]);
        if (this.pending.get(id) !== pending) return;
        if (rest.length) verify(rest[0], rest.slice(1));
        else this.cancel(id);
      }, delay);
    };
    verify(delay, rechecks);
  };
}

export function useDeviceStatus({ reloadOnShow = false } = {}) {
  const [store] = useState(() => new StatusStore());
  const statuses = useSyncExternalStore(store.subscribe, store.snapshot);
  useEffect(() => {
    let deferredScene: number | undefined;
    const resume = () => {
      if (!document.hidden && deferredScene) {
        store.followScene(deferredScene);
        deferredScene = undefined;
      }
    };
    const sync = (e: StorageEvent) => {
      if (e.key === null || (e.key === CACHE.lastScene && !e.newValue)) deferredScene = undefined;
      if (!e.newValue) return;
      if (e.key === CACHE.lastScene) {
        deferredScene = loadLocal(CACHE.lastScene, 0);
        resume();
        return;
      }
      if (e.key !== CACHE.statuses) return;
      // パネルは開くたびに読み直す。非表示中は進行中の取得・操作がある場合だけ同期する。
      if (reloadOnShow && document.hidden && !store.hasWork()) return;
      store.syncCache(Date.now(), false);
    };
    window.addEventListener("storage", sync);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("storage", sync);
      document.removeEventListener("visibilitychange", resume);
      store.reset();
    };
  }, [store, reloadOnShow]);
  return { store, statuses };
}
