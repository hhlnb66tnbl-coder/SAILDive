const test=require("node:test"),assert=require("node:assert/strict"),path=require("node:path"),fs=require("node:fs"),vm=require("node:vm");
const {translate}=require("../app/i18n");
const {local}=require("../app/commands");
test("SAILDive branding is visible without replacing arbitrary user content",()=>{
 assert.equal(translate("zh-Hans","Ask Opensky…"),"问问 SAILDive…");
 assert.equal(translate("en","Ask Opensky…"),"Ask SAILDive…");
 assert.equal(translate("en","Compare Opensky with other apps"),"Compare Opensky with other apps");
 assert.equal(local("SAILDive press win","en","win32").text,"meta");
 assert.equal(local("Opensky press win","en","win32").text,"meta");
});
test("voice waveform honors physical size and redraws only while listening",()=>{
 const code=fs.readFileSync(path.join(__dirname,"../app/wave.js"),"utf8");
 let pending=null,frames=0;
 const ctx={setTransform(){},clearRect(){frames++},beginPath(){},moveTo(){},lineTo(){},stroke(){},closePath(){},fill(){}};
 const canvas={clientWidth:104,clientHeight:26,width:0,height:0,getContext:()=>ctx};
 const sandbox={devicePixelRatio:2,getComputedStyle:()=>({getPropertyValue:()=>"#99dcff"}),matchMedia:()=>({matches:false}),requestAnimationFrame:fn=>{pending=fn;return 1},cancelAnimationFrame(){pending=null}};
 vm.createContext(sandbox);vm.runInContext(code+"\nthis.WaveClass=Wave;",sandbox);
 const wave=new sandbox.WaveClass(canvas);wave.set(.6);wave.start();pending(100);
 assert.equal(canvas.width,208);assert.equal(canvas.height,52);
 canvas.clientWidth=56;pending(140);assert.equal(canvas.width,112);
 assert(frames>=2);wave.stop();assert.equal(pending,null);
});
