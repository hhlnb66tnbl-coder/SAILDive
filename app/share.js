// A screen choice lasts until quit. Keep it separate from saved preferences:
// the same display ID on another day can mean a different screen.
const missing = "Choose a screen in Settings → More.";
class WorkScreen {
  constructor(screen, automatic = false) {
    this.screen = screen;
    this.automatic = automatic;
  }
  all() {
    return this.screen.getAllDisplays?.() ?? [];
  }
  options() {
    const displays = this.all();
    if (displays.length < 2 && this.id == null) return [];
    const main = this.screen.getPrimaryDisplay().id;
    const choices = displays
      .filter((d) => this.unique(d.id, displays))
      .map(({ id, label, bounds }) => ({
        id,
        main: id === main,
        label,
        width: bounds.width,
        height: bounds.height,
        selected: !this.disconnected && (this.automatic ? id === this.id : id === (this.id ?? main)),
      }))
      .sort((a, b) => Number(b.main) - Number(a.main));
    return this.automatic ? [{ id: "auto", selected: this.id == null, automatic: true }, ...choices] : choices;
  }
  unique(id, displays = this.all()) {
    if (!Number.isSafeInteger(id) || id === -1 || id === -10) return;
    const matches = displays.filter((d) => d.id === id);
    if (matches.length === 1) return matches[0];
  }
  choose(id) {
    if (!this.options().some((d) => d.id === id)) throw Error(missing);
    this.id = id !== "auto" && this.all().length > 1 ? id : undefined;
    this.autoId = undefined;
    this.disconnected = false;
  }
  follow(id) {
    if (!this.automatic || this.id != null) return false;
    const before = this.display().id;
    this.autoId = this.unique(id)?.id;
    return before !== this.display().id;
  }
  removed(id) {
    // Even if the OS reuses the ID, don't share a replacement unasked.
    if (this.id != null && this.id === id) this.disconnected = true;
    if (this.autoId === id) this.autoId = undefined;
  }
  display() {
    if (this.id == null) return this.unique(this.autoId) ?? this.screen.getPrimaryDisplay();
    const found = this.unique(this.id);
    if (!found || this.disconnected) throw Error(missing);
    return found;
  }
  source(sources, number, secondaryNumber) {
    const { id } = this.display();
    if (id !== this.screen.getPrimaryDisplay().id) {
      const matches = sources.filter((s) => s.display_id === String(id));
      if (matches.length) return matches.length === 1 ? matches[0] : null;
      if (sources.some(s => s.display_id) || !secondaryNumber || sources.length < 2) return null;
      return primarySource(sources, id, secondaryNumber);
    }
    if (sources.length === 1 && !sources[0].display_id && this.all().length > 1)
      return null;
    return primarySource(sources, id, number);
  }
}

// Electron names the display of each screen, except on Windows when it
// captures without DirectX. There `screen:<number>:0` carries the number
// Windows gives the display, and `number()` asks Windows for the main one's.
function primarySource(sources, id, number) {
  const only = (list) => (list.length === 1 ? list[0] : null);
  const named = sources.filter((s) => s.display_id === String(id));
  if (named.length) return only(named);
  if (sources.length <= 1) return sources[0]?.display_id ? null : only(sources);
  if (!number || sources.some((s) => s.display_id)) return null;
  const main = number();
  if (!Number.isSafeInteger(main)) return null;
  return only(sources.filter((s) => s.id.startsWith(`screen:${main}:`)));
}

const sameRect = (a, b) => !!a && !!b && ["x", "y", "width", "height"].every(key => a[key] === b[key]);
function physicalDisplay(screen, display, atPoint) {
  const { x, y, width, height } = display.bounds;
  const scale = display.scaleFactor;
  if (!(width > 2 && height > 2 && Number.isFinite(scale) && scale > 0)) throw Error("Display changed. Ask again.");
  const convert = (dx, dy) => screen.dipToScreenPoint({ x: x + dx, y: y + dy });
  const middle = convert(Math.floor(width / 2), Math.floor(height / 2));
  const actual = atPoint(middle);
  const first = convert(1, 1), last = convert(width - 1, height - 1);
  const tolerance = Math.ceil(scale * 3);
  if (!actual || actual.width <= 0 || actual.height <= 0 ||
      Math.abs(actual.width - width * scale) > tolerance ||
      Math.abs(actual.height - height * scale) > tolerance ||
      Math.abs(first.x - actual.x - scale) > tolerance ||
      Math.abs(first.y - actual.y - scale) > tolerance ||
      Math.abs(actual.x + actual.width - last.x - scale) > tolerance ||
      Math.abs(actual.y + actual.height - last.y - scale) > tolerance ||
      middle.x < actual.x || middle.x >= actual.x + actual.width ||
      middle.y < actual.y || middle.y >= actual.y + actual.height)
    throw Error("Display changed. Ask again.");
  return actual;
}
// A native foreground monitor takes precedence over the pointer. Don't guess
// when mixed-DPI conversion is ambiguous; only the pointer fallback is used.
function automaticDisplay(screen, displays, foreground, readBounds) {
  if (foreground) {
    const matches = displays.filter(display => {
      try { return sameRect(readBounds(display), foreground); } catch { return false; }
    });
    if (matches.length === 1) return matches[0];
    throw Error("Display changed. Ask again.");
  }
  const point = screen.getCursorScreenPoint();
  const containing = displays.filter(({ bounds: b }) => point.x >= b.x && point.x < b.x + b.width && point.y >= b.y && point.y < b.y + b.height);
  return containing.length === 1 ? containing[0] : screen.getPrimaryDisplay();
}

// Finding the screens can take a second. Speaking or asking for something else
// in that time must not withdraw the share. Only Stop does.
function createShare(find) {
  let session = 0;
  return {
    end: () => session++,
    async answer(callback) {
      const mine = session;
      let video = null;
      try {
        const found = await find();
        if (mine === session) video = found;
      } catch {}
      // Electron accepts one answer and throws if the window is gone.
      try {
        callback(video ? { video } : null);
      } catch {}
    },
  };
}

module.exports = { createShare, primarySource, WorkScreen, physicalDisplay, automaticDisplay, sameRect };
