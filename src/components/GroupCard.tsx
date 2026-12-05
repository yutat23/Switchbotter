import type { CSSProperties, ReactNode } from "react";
import type { Status } from "../api";
import {
  brightnessCommand,
  colorCommand,
  colorTempCommand,
  contrastInk,
  curtainCommand,
  isPowerOn,
  lightCapabilities,
  lightSwatchRgb,
  parseColorTemp,
  parseRgb,
  powerPatch,
  rememberLightMode,
  resolveLightMode,
  rgbToCss,
  type DeviceItem,
  type LightCaps,
  type Rgb,
} from "../devices";
import { useI18n } from "../i18n";
import type { DeviceGroup } from "../prefs";
import { Pill, Spinner, Toggle } from "./Controls";
import type { StatusEntry } from "./DeviceCard";
import { Icon, type IconName } from "./Icon";
import { LightControls } from "./LightControls";

export type GroupCommandBuilder = (
  device: DeviceItem,
  status: Status,
) => { command: string; parameter?: unknown; patch?: Status } | null;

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
  const toggleTargets = members.filter((d) => {
    if (d.kind === "light" || d.kind === "plug" || d.kind === "humidifier" || d.kind === "fan") return true;
    if (d.kind === "bot") return getStatus(d.deviceId).deviceMode === "switchMode";
    return false;
  });
  const lightMembers = members.filter((d) => d.kind === "light");
  const curtainMembers = members.filter((d) => d.kind === "curtain");
  const allCurtains = members.length > 0 && curtainMembers.length === members.length;

  let onCount = 0;
  let totalCount = members.length;
  if (allCurtains) {
    onCount = curtainMembers.filter((d) => {
      const pos = getStatus(d.deviceId).slidePosition;
      return typeof pos === "number" && pos < 95;
    }).length;
  } else if (toggleTargets.length > 0) {
    totalCount = toggleTargets.length;
    onCount = toggleTargets.filter((d) => isPowerOn(getStatus(d.deviceId))).length;
  }
  const on = onCount > 0;

  const lightCaps: LightCaps = {
    brightness: lightMembers.length > 0,
    color: lightMembers.some((d) => lightCapabilities(d.deviceType).color),
    colorTemp: lightMembers.some((d) => lightCapabilities(d.deviceType).colorTemp),
  };

  // 代表値（点灯中ライト優先、なければ全ライトから算出）
  const activeLights = lightMembers.filter((d) => isPowerOn(getStatus(d.deviceId)));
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

interface Props {
  group: DeviceGroup;
  members: DeviceItem[];
  statuses: Record<string, StatusEntry>;
  busy: boolean;
  favorite?: boolean;
  onCommand: GroupCommandFn;
  onEdit: () => void;
}

export function GroupCard({ group, members, statuses, busy, favorite, onCommand, onEdit }: Props) {
  const { t } = useI18n();
  const sum = summarizeGroup(members, (id) => statuses[id]?.data ?? {});
  const disabled = busy || sum.members.length === 0;

  const setPower = (v: boolean) =>
    onCommand(sum.toggleTargets, (_d, s) => ({
      command: v ? "turnOn" : "turnOff",
      parameter: "default",
      patch: powerPatch(s, v),
    }));

  const sub = (() => {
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
  })();

  let controls: ReactNode = null;
  if (sum.lightMembers.length > 0) {
    controls = (
      <LightControls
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
          colorLights.forEach((d) => rememberLightMode(d.deviceId, "color"));
          onCommand(colorLights, () => c);
        }}
        onColorTemp={(k) => {
          const c = colorTempCommand(k);
          const tempLights = sum.lightMembers.filter((d) => lightCapabilities(d.deviceType).colorTemp);
          tempLights.forEach((d) => rememberLightMode(d.deviceId, "temp"));
          onCommand(tempLights, () => c);
        }}
      />
    );
  } else if (sum.allCurtains) {
    controls = (
      <div className="btn-row">
        <Pill icon="up" disabled={disabled} onClick={() => onCommand(sum.curtainMembers, (d) => curtainCommand(d.deviceType, true))}>
          {t("dev.open")}
        </Pill>
        <Pill icon="down" disabled={disabled} onClick={() => onCommand(sum.curtainMembers, (d) => curtainCommand(d.deviceType, false))}>
          {t("dev.close")}
        </Pill>
      </div>
    );
  }

  let tileStyle: CSSProperties | undefined;
  if (sum.swatch) {
    tileStyle = { "--c": rgbToCss(sum.swatch), "--c-ink": contrastInk(sum.swatch) } as CSSProperties;
  }

  const toggleable = sum.toggleTargets.length > 0;

  return (
    <article className={`tile ${sum.catClass}${sum.on ? " on" : ""}${sum.members.length === 0 ? " dim" : ""}`} style={tileStyle}>
      <header className="tile-head">
        {toggleable ? (
          <button
            className="tile-icon clickable"
            disabled={disabled}
            title={sum.on ? t("dev.turnOff") : t("dev.turnOn")}
            onClick={() => setPower(!sum.on)}
          >
            <Icon name={sum.icon} size={20} />
          </button>
        ) : (
          <div className="tile-icon">
            <Icon name={sum.icon} size={20} />
          </div>
        )}
        <div className="tile-head-right">
          {busy && <Spinner />}
          {favorite && <Icon name="star" size={12} className="fav-mark" />}
          <button type="button" className="group-badge" title={t("grp.edit")} onClick={onEdit}>
            <Icon name="layers" size={11} />
            {sum.members.length}
          </button>
          {toggleable && (
            <Toggle checked={sum.on} disabled={disabled} label={t("dev.power", { name: group.name })} onChange={setPower} />
          )}
        </div>
      </header>
      <div className="tile-name" title={group.name}>
        {group.name}
      </div>
      <div className="tile-sub">{sub}</div>
      {controls && <div className="tile-controls">{controls}</div>}
    </article>
  );
}
