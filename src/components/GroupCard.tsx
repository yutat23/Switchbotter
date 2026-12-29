import type { CSSProperties, ReactNode } from "react";
import type { Status } from "../api";
import { groupState, type GroupCommandBuilder } from "../commands";
import {
  brightnessCommand,
  colorCommand,
  colorTempCommand,
  contrastInk,
  curtainCommand,
  curtainCanPause,
  isPowerOn,
  lightCapabilities,
  lightSwatchRgb,
  parseColorTemp,
  parseRgb,
  powerPatch,
  resolveLightMode,
  rgbToCss,
  type DeviceItem,
  type StatusEntry,
  type LightCaps,
  type Rgb,
} from "../devices";
import { useI18n, type TFn } from "../i18n";
import type { DeviceGroup } from "../prefs";
import { Pill, Toggle } from "./Controls";
import { TileHeader, type FavoriteProps } from "./TileHeader";
import { Icon, type IconName } from "./Icon";
import { LightControls } from "./LightControls";

export type GroupCommandFn = (targets: DeviceItem[], build: GroupCommandBuilder) => void;

export interface GroupSummary {
  members: DeviceItem[];
  toggleTargets: DeviceItem[];
  lightMembers: DeviceItem[];
  curtainMembers: DeviceItem[];
  allCurtains: boolean;
  onCount: number;
  totalCount: number;
  on: boolean;
  lightCaps: LightCaps;
  brightness: number;
  colorTemp: number | null;
  rgb: Rgb | null;
  swatch: Rgb | null;
  icon: IconName;
  catClass: string;
}

/** グループに所属するメンバーから現在の状態・対応操作を集計する */
export function summarizeGroup(
  members: DeviceItem[],
  getStatus: (id: string) => Status,
): GroupSummary {
  // 押すモードの Bot は一括の ON/OFF 操作には含めない。
  members = members.filter((d) => d.kind !== "bot" || getStatus(d.deviceId).deviceMode === "switchMode");
  const toggleTargets = members.filter((d) => d.kind !== "curtain");
  const lightMembers = members.filter((d) => d.kind === "light");
  const curtainMembers = members.filter((d) => d.kind === "curtain");
  const allCurtains = members.length > 0 && curtainMembers.length === members.length;

  let onCount = 0;
  let totalCount = members.length;
  if (allCurtains) {
    onCount = curtainMembers.filter((d) => {
      const pos = getStatus(d.deviceId).slidePosition;
      return typeof pos === "number" && (d.deviceType === "Blind Tilt" ? pos > 0 && pos < 100 : pos < 95);
    }).length;
  } else if (toggleTargets.length > 0) {
    totalCount = toggleTargets.length;
    onCount = toggleTargets.filter((d) => isPowerOn(d, getStatus(d.deviceId))).length;
  }
  const on = onCount > 0;

  const lightCaps: LightCaps = {
    brightness: lightMembers.length > 0,
    color: lightMembers.some((d) => lightCapabilities(d.deviceType).color),
    colorTemp: lightMembers.some((d) => lightCapabilities(d.deviceType).colorTemp),
  };

  // 代表値（点灯中ライト優先、なければ全ライトから算出）
  const activeLights = lightMembers.filter((d) => isPowerOn(d, getStatus(d.deviceId)));
  const sampleLights = activeLights.length > 0 ? activeLights : lightMembers;

  const bValues = sampleLights
    .map((d) => getStatus(d.deviceId).brightness)
    .filter((v): v is number => typeof v === "number");
  const brightness = bValues.length ? Math.round(bValues.reduce((a, b) => a + b, 0) / bValues.length) : 100;

  let colorTemp: number | null = null;
  let rgb: Rgb | null = null;
  let swatch: Rgb | null = null;
  for (const d of sampleLights) {
    const st = getStatus(d.deviceId);
    const caps = lightCapabilities(d.deviceType);
    const mode = resolveLightMode(d.deviceId, st, caps);
    if (colorTemp === null && mode === "temp") colorTemp = parseColorTemp(st);
    if (rgb === null && caps.color) rgb = parseRgb(st.color);
    if (swatch === null) swatch = lightSwatchRgb(d.deviceId, st, caps);
  }

  let icon: IconName = "layers";
  let catClass = "cat-group";
  if (members.length > 0 && lightMembers.length === members.length) {
    icon = "bulb";
    catClass = "cat-light";
  } else if (allCurtains) {
    icon = "curtain";
    catClass = "cat-curtain";
  } else if (members.length > 0 && members.every((d) => d.kind === "plug" || d.kind === "bot")) {
    icon = "plug";
    catClass = "cat-switch";
  }

  return {
    members,
    toggleTargets,
    lightMembers,
    curtainMembers,
    allCurtains,
    onCount,
    totalCount,
    on,
    lightCaps,
    brightness,
    colorTemp,
    rgb,
    swatch: on && lightMembers.length > 0 ? swatch : null,
    icon,
    catClass,
  };
}

export function groupLabel(sum: GroupSummary, t: TFn) {
  if (sum.members.length === 0) return t("grp.noMembers");
  if (sum.allCurtains) {
    return sum.onCount > 0
      ? t("grp.nOpenOf", { on: sum.onCount, total: sum.totalCount })
      : t("grp.allClosedCount", { total: sum.totalCount });
  }
  if (sum.toggleTargets.length > 0) {
    const state =
      sum.onCount === 0
        ? t("grp.allOffCount", { total: sum.totalCount })
        : sum.onCount === sum.totalCount
          ? t("grp.allOnCount", { total: sum.totalCount })
          : t("grp.nOnOf", { on: sum.onCount, total: sum.totalCount });
    if (sum.on && sum.lightMembers.length > 0) {
      return `${state} · ${sum.brightness}%`;
    }
    return state;
  }
  return t("grp.memberCount", { n: sum.members.length });
}

/** 混在するグループでも電源・調光・カーテンはそれぞれ対応機器だけを操作する。 */
export function GroupControls({ sum, disabled, onCommand, compact }: {
  sum: GroupSummary;
  disabled: boolean;
  onCommand: GroupCommandFn;
  compact?: boolean;
}) {
  const { t } = useI18n();
  const curtains = sum.curtainMembers;
  const pausable = curtains.filter((d) => curtainCanPause(d.deviceType));
  return (
    <>
      {sum.lightMembers.length > 0 && (
        <LightControls
          compact={compact}
          caps={sum.lightCaps}
          brightness={sum.brightness}
          colorTemp={sum.colorTemp}
          rgb={sum.rgb}
          disabled={disabled}
          onBrightness={(v) => {
            const c = brightnessCommand(v);
            onCommand(sum.lightMembers, () => c);
          }}
          onColor={(rgb) => {
            const c = colorCommand(rgb);
            const colorLights = sum.lightMembers.filter((d) => lightCapabilities(d.deviceType).color);
            onCommand(colorLights, () => c);
          }}
          onColorTemp={(k) => {
            const c = colorTempCommand(k);
            const tempLights = sum.lightMembers.filter((d) => lightCapabilities(d.deviceType).colorTemp);
            onCommand(tempLights, () => c);
          }}
        />
      )}
      {curtains.length > 0 && (
        <div className="btn-row" role="group" aria-label={t("view.curtain")}>
          {!sum.allCurtains && <Icon name="curtain" size={16} />}
          <Pill icon="up" disabled={disabled} onClick={() => onCommand(curtains, (d) => curtainCommand(d.deviceType, true))}>
            {t("dev.open")}
          </Pill>
          {pausable.length > 0 && (
            <Pill icon="pause" disabled={disabled} title={t("dev.pause")}
              onClick={() => onCommand(pausable, () => ({ command: "pause" }))} />
          )}
          <Pill icon="down" disabled={disabled} onClick={() => onCommand(curtains, (d) => curtainCommand(d.deviceType, false))}>
            {t("dev.close")}
          </Pill>
        </div>
      )}
    </>
  );
}

interface Props extends FavoriteProps {
  group: DeviceGroup;
  members: DeviceItem[];
  statuses: Record<string, StatusEntry>;
  busy: boolean;
  onCommand: GroupCommandFn;
  onRetry: (ids: string[]) => void;
  onEdit: () => void;
}

export function GroupCard({ group, members, statuses, busy, favorite, onFavorite, onCommand, onRetry, onEdit }: Props) {
  const { t } = useI18n();
  const sum = summarizeGroup(members, (id) => statuses[id]?.data ?? {});
  const { failed, waiting } = groupState(members, statuses);
  const disabled = busy || waiting || sum.members.length === 0;

  const setPower = (v: boolean) =>
    onCommand(sum.toggleTargets, (d, s) => ({
      command: v ? "turnOn" : "turnOff",
      parameter: "default",
      patch: powerPatch(d, s, v),
    }));

  const sub = (() => {
    if (failed.length) return t("grp.unavailable", { n: failed.length });
    if (waiting) return "…";
    return groupLabel(sum, t);
  })();

  let controls: ReactNode = null;
  if (failed.length) {
    controls = <Pill icon="refresh" disabled={busy || failed.some((d) => statuses[d.deviceId].loading)}
      onClick={() => onRetry(failed.map((d) => d.deviceId))}>{t("upd.retry")}</Pill>;
  } else if (sum.lightMembers.length || sum.curtainMembers.length) {
    controls = <GroupControls sum={sum} disabled={disabled} onCommand={onCommand} />;
  }

  let tileStyle: CSSProperties | undefined;
  if (sum.swatch) {
    tileStyle = { "--c": rgbToCss(sum.swatch), "--c-ink": contrastInk(sum.swatch) } as CSSProperties;
  }

  const toggleable = !waiting && sum.toggleTargets.length > 0;

  return (
    <article className={`tile ${sum.catClass}${sum.on && !waiting ? " on" : ""}${failed.length ? " warn" : ""}${sum.members.length === 0 ? " dim" : ""}`} style={tileStyle}>
      <TileHeader
        name={group.name}
        icon={sum.icon}
        sub={sub}
        on={sum.on}
        busy={busy}
        favorite={favorite}
        onFavorite={onFavorite}
        disabled={disabled}
        onToggle={toggleable ? () => setPower(!sum.on) : undefined}
      >
        <button type="button" className="group-badge" title={t("grp.edit")}
          aria-label={`${t("grp.edit")} · ${group.name}`} onClick={onEdit}>
          <Icon name="layers" size={13} />
          {sum.members.length}
        </button>
        {toggleable && <Toggle checked={sum.on} disabled={disabled} label={t("dev.power", { name: group.name })} onChange={setPower} />}
      </TileHeader>
      {controls && <div className="tile-controls">{controls}</div>}
    </article>
  );
}
