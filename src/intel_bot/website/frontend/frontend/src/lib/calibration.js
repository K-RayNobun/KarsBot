import { useSyncExternalStore } from 'react';
import { FiBookmark, FiMessageCircle, FiFlag, FiGrid, FiActivity, FiPlus, FiBell, FiUser } from 'react-icons/fi';
import { MdBookmarkBorder, MdOutlineChatBubbleOutline, MdOutlineFlag, MdGridView, MdInsights, MdAdd, MdOutlineNotifications, MdOutlinePersonOutline } from 'react-icons/md';
import { RiBookmarkLine, RiChat3Line, RiFlagLine, RiLayoutGridLine, RiLineChartLine, RiAddLine, RiNotification3Line, RiUserLine } from 'react-icons/ri';
import { TbBookmark, TbMessageCircle, TbFlag, TbLayoutGrid, TbChartBar, TbPlus, TbBell, TbUser } from 'react-icons/tb';
import { IoBookmarkOutline, IoChatbubbleOutline, IoFlagOutline, IoGridOutline, IoStatsChartOutline, IoAddOutline, IoNotificationsOutline, IoPersonOutline } from 'react-icons/io5';

/**
 * Visual calibration store (UI audit §6): a mini draggable widget lets the
 * team try fonts, reds, borders, icon families and icon render modes live on
 * the demo. Settings persist locally and apply through CSS variables on the
 * root element plus data-attributes components can style against.
 */

export const FONTS = [
  { key: 'manrope', label: 'Manrope (défaut)', value: "'Manrope', system-ui, sans-serif" },
  { key: 'system', label: 'System UI', value: "system-ui, -apple-system, 'Segoe UI', sans-serif" },
  { key: 'georgia', label: 'Georgia (serif)', value: "Georgia, 'Times New Roman', serif" },
  { key: 'trebuchet', label: 'Trebuchet MS', value: "'Trebuchet MS', 'Lucida Grande', sans-serif" },
  { key: 'verdana', label: 'Verdana', value: "Verdana, Geneva, sans-serif" },
  { key: 'courier', label: 'Courier New (mono)', value: "'Courier New', Courier, monospace" },
];

export const REDS = [
  { key: 'current', label: 'Blanc (défaut)', value: '#ffffff', valueLight: '#ffffff' },
  { key: 'dark', label: 'Rouge sombre', value: '#a31f1f', valueLight: '#8a1414' },
  { key: 'bordeaux', label: 'Bordeaux', value: '#6e1226', valueLight: '#5a0e20' },
  { key: 'carmin', label: 'Carmin', value: '#b3123c', valueLight: '#960f33' },
  { key: 'vermillon', label: 'Vermillon', value: '#e04a2f', valueLight: '#c23a22' },
  { key: 'brique', label: 'Rouge brique', value: '#922b21', valueLight: '#7a231b' },
  { key: 'grenat', label: 'Grenat', value: '#8c1c2b', valueLight: '#731624' },
];

export const BORDERS = [
  { key: 'none', label: 'Aucune', width: '0px', style: 'solid' },
  { key: 'thin', label: 'Fine', width: '1px', style: 'solid' },
  { key: 'bold', label: 'Grasse', width: '2px', style: 'solid' },
  { key: 'xbold', label: 'Très grasse', width: '3.5px', style: 'solid' },
  { key: 'dashed', label: 'Rayée', width: '1.5px', style: 'dashed' },
];

export const ICON_FAMILIES = [
  { key: 'lucide', label: 'Lucide (défaut)' },
  { key: 'fi', label: 'Feather' },
  { key: 'md', label: 'Material' },
  { key: 'ri', label: 'Remix' },
  { key: 'tb', label: 'Tabler' },
  { key: 'io5', label: 'Ionics 5' },
];

/** Semantic icon per family: the rail and the tab bar follow the widget live. */
const FAMILY_ICONS = {
  lucide: null, // the app's own set, kept as the default
  fi: { save: FiBookmark, comment: FiMessageCircle, report: FiFlag, hub: FiGrid, activity: FiActivity, publish: FiPlus, notifications: FiBell, profile: FiUser },
  md: { save: MdBookmarkBorder, comment: MdOutlineChatBubbleOutline, report: MdOutlineFlag, hub: MdGridView, activity: MdInsights, publish: MdAdd, notifications: MdOutlineNotifications, profile: MdOutlinePersonOutline },
  ri: { save: RiBookmarkLine, comment: RiChat3Line, report: RiFlagLine, hub: RiLayoutGridLine, activity: RiLineChartLine, publish: RiAddLine, notifications: RiNotification3Line, profile: RiUserLine },
  tb: { save: TbBookmark, comment: TbMessageCircle, report: TbFlag, hub: TbLayoutGrid, activity: TbChartBar, publish: TbPlus, notifications: TbBell, profile: TbUser },
  io5: { save: IoBookmarkOutline, comment: IoChatbubbleOutline, report: IoFlagOutline, hub: IoGridOutline, activity: IoStatsChartOutline, publish: IoAddOutline, notifications: IoNotificationsOutline, profile: IoPersonOutline },
};

export const RENDER_MODES = [
  { key: 'outlined', label: 'Contour coloré (sans fond)' },
  { key: 'background', label: 'Fond coloré' },
];

const DEFAULTS = { font: 'manrope', red: 'current', border: 'thin', icons: 'lucide', render: 'outlined' };
const STORAGE_KEY = 'kars:calibration';

let settings = { ...DEFAULTS };
let listeners = new Set();
let applied = false;

function persist() { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* private mode */ } }

/** Writes the CSS variables and data-attributes the stylesheets read. */
function apply() {
  const root = document.documentElement;
  const font = FONTS.find((f) => f.key === settings.font) || FONTS[0];
  const red = REDS.find((r) => r.key === settings.red) || REDS[0];
  const border = BORDERS.find((b) => b.key === settings.border) || BORDERS[1];
  root.style.setProperty('--lux-font', font.value);
  root.style.setProperty('--kars-rail-red', red.value);
  root.style.setProperty('--kars-rail-red-ink', '#fff');
  root.style.setProperty('--kars-cal-border-width', border.width);
  root.style.setProperty('--kars-cal-border-style', border.style);
  root.dataset.calIcons = settings.icons;
  root.dataset.calRender = settings.render;
}

function init() {
  if (applied) return;
  applied = true;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved) settings = { ...DEFAULTS, ...saved };
  } catch { /* malformed cache */ }
  apply();
}

export function getCalibration() { init(); return settings; }

export function setCalibration(patch) {
  init();
  settings = { ...settings, ...patch };
  apply();
  persist();
  listeners.forEach((fn) => fn());
}

export function resetCalibration() { setCalibration(DEFAULTS); }

function subscribe(fn) { init(); listeners.add(fn); return () => listeners.delete(fn); }

/** React binding: re-renders the subscriber on every live change. */
export function useCalibration() {
  return useSyncExternalStore(subscribe, getCalibration);
}

/** The icon of a semantic slot under the family currently under test (null = the app's lucide icon). */
export function calibrationIcon(name) {
  init();
  const family = FAMILY_ICONS[settings.icons];
  return family ? family[name] : null;
}
