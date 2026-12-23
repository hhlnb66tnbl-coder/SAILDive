const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { WorkScreen, physicalDisplay, automaticDisplay } = require("../app/share");
const { frameMatchesDisplay } = require("../app/screen-sample");
const { gridPoint, Pointer } = require("../app/pointer");
const { windowsClick } = require("../app/input-guard");
const { WhisperServer, backendAvailable } = require("../app/whisper");
const displays = [
  { id: 1, scaleFactor: 1, rotation: 0, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, pixels: { x: 0, y: 0, width: 1920, height: 1080 } },
  { id: 2, scaleFactor: 1.5, rotation: 0, bounds: { x: -1707, y: -100, width: 1707, height: 960 }, pixels: { x: -2560, y: -150, width: 2560, height: 1440 } },
  { id: 3, scaleFactor: 1.25, rotation: 90, bounds: { x: 1920, y: -1440, width: 864, height: 1536 }, pixels: { x: 1920, y: -1800, width: 1080, height: 1920 } },
  { id: 4, scaleFactor: 2, rotation: 0, bounds: { x: 0, y: 1080, width: 1920, height: 1080 }, pixels: { x: 0, y: 1080, width: 3840, height: 2160 } },
];
function contains(rect, p) { return p.x >= rect.x && p.x < rect.x + rect.width && p.y >= rect.y && p.y < rect.y + rect.height; }
function fixture() {
  const screen = { getAllDisplays: () => displays, getPrimaryDisplay: () => displays[0], getCursorScreenPoint: () => ({ x: -400, y: 100 }), dipToScreenPoint(point) {
    const d = displays.find(({ bounds }) => contains(bounds, point));
    return { x: Math.round(d.pixels.x + (point.x - d.bounds.x) * d.scaleFactor), y: Math.round(d.pixels.y + (point.y - d.bounds.y) * d.scaleFactor) };
  } };
  const at = p => displays.find(d => contains(d.pixels, p))?.pixels;
  return { screen, at };
}
test("physical monitor geometry uses native pixels on negative, vertical and mixed-DPI displays", () => {
  const { screen, at }=fixture();
  for (const d of displays) {
    const native=physicalDisplay(screen,d,at);assert.deepEqual(native,d.pixels);
    assert.deepEqual(gridPoint(native,{x:0,y:0}),{x:native.x,y:native.y});
    assert.deepEqual(gridPoint(native,{x:1000,y:1000}),{x:native.x+native.width-1,y:native.y+native.height-1});
  }
  assert.throws(()=>physicalDisplay(screen,displays[1],()=>displays[0].pixels),/Display changed/);
});
test("foreground selection follows a native monitor, locks the choice, preserves explicit selection and rejects mismatched geometry", () => {
  const {screen,at}=fixture();const read=d=>physicalDisplay(screen,d,at);
  const w=new WorkScreen(screen,true);
  assert.equal(automaticDisplay(screen,displays,displays[2].pixels,read).id,3);
  assert.equal(w.follow(3),true);assert.equal(w.display().id,3);assert.equal(w.follow(3),false);
  w.choose(2);assert.equal(w.follow(3),false);assert.equal(w.display().id,2);
  w.choose('auto');assert.equal(w.follow(4),true);assert.equal(w.display().id,4);
  assert.equal(automaticDisplay(screen,displays,null,read).id,2);
  assert.throws(()=>automaticDisplay(screen,displays,{x:999,y:999,width:1,height:1},read),/Display changed/);
  w.removed(4);assert.equal(w.display().id,1);
});
test("capture accepts proportional downscaling, rejects mismatched aspect or empty frame",()=>{
  for(const d of displays) {const e=d.pixels;assert(frameMatchesDisplay(e.width,e.height,e));assert(frameMatchesDisplay(Math.round(e.width*0.63),Math.round(e.height*0.63),e));}
  assert(!frameMatchesDisplay(1920,1080,{width:1080,height:1920}));assert(!frameMatchesDisplay(0,0,{width:1920,height:1080}));
});
test("secondary capture fallback requires a unique verified native index",()=>{
  const {screen}=fixture();const w=new WorkScreen(screen,true);w.follow(2);
  const a={id:'screen:0:0',display_id:''},b={id:'screen:4:0',display_id:''};
  assert.equal(w.source([a,b],undefined,()=>4),b);assert.equal(w.source([b],undefined,()=>4),null);
  assert.equal(w.source([a,b,b],undefined,()=>4),null);assert.equal(w.source([a,{...b,display_id:'9'}],undefined,()=>4),null);
});
test("virtual desktop clicks preserve negative origin and reject out-of-range or unrepresentable input",()=>{
  const area=[-2560,-1800,6400,5040];const p={x:-1700,y:-900};const data=windowsClick(p,area,2,1);
  assert.equal(Math.floor(data.readInt32LE(8)*area[2]/65536)+area[0],p.x);
  assert.equal(Math.floor(data.readInt32LE(12)*area[3]/65536)+area[1],p.y);
  assert.throws(()=>windowsClick({x:-2561,y:0},area,2,1),/Display changed/);
  assert.throws(()=>windowsClick({x:1,y:0},[0,0,131072,1080],2,1),/Display changed/);
});
test("portable CPU runtime is selected independently of the original PC's venv",()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'saildive-portable-'));
  try {
    for(const f of ['sensevoice/server.py','sensevoice/model.int8.onnx','sensevoice/tokens.txt','sensevoice/python/python.exe','sensevoice/python/python312.dll','sensevoice/python/python312._pth','sensevoice/python/Lib/site-packages/numpy/marker','sensevoice/python/Lib/site-packages/sherpa_onnx/marker']) {const p=path.join(dir,f);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,'');}
    assert(backendAvailable(dir,'win32','sensevoice'));const server=new WhisperServer(dir,{platform:'win32'});assert.equal(server.backend,'sensevoice');assert.deepEqual(server.programs,['sensevoice/python/python.exe']);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
