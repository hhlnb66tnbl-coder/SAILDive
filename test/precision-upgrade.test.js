const test=require("node:test"),assert=require("node:assert/strict");
const {drawScreen,detailRect}=require("../app/screen-sample");
const {comparisonReader}=require("../app/controls/comparison-image");
test("DeepSeek captures original 2560px image and keeps other providers at the original limit",()=>{
 const canvas={getContext:()=>({drawImage(){}}),toDataURL:(type,q)=>({type,q,width:canvas.width,height:canvas.height})};
 const rect={x:0,y:0,width:2560,height:1440};
 assert.deepEqual(drawScreen(canvas,{},rect,false,2560),{type:"image/jpeg",q:.92,width:2560,height:1440});
 assert.deepEqual(drawScreen(canvas,{},rect),{type:"image/jpeg",q:.78,width:1440,height:810});
 const small={x:0,y:0,width:1280,height:720};
 assert.equal(drawScreen(canvas,{},small,false,2560).width,1280);
 assert.deepEqual(detailRect(2560,1440,{x:500,y:500,w:250,h:250}).rect,{x:1280,y:720,width:640,height:360});
});
test("guard keeps the 1440 by 810 comparison grid and reuses only two decoded frames",()=>{
 let reads=0,resizes=0;
 const image=(w,h)=>({getSize:()=>({width:w,height:h}),resize(opts){resizes++;assert.equal(opts.quality,"good");return image(opts.width,opts.height)}});
 const read=comparisonReader({createFromDataURL(frame){reads++;return frame==="low"?image(1440,810):image(2560,1440)}});
 assert.deepEqual(read("a").getSize(),{width:1440,height:810});
 assert.deepEqual(read("a").getSize(),{width:1440,height:810});
 assert.deepEqual(read("low").getSize(),{width:1440,height:810});
 assert.equal(resizes,1);assert.equal(reads,2);
 read("a");read("b");read("low");assert.equal(reads,4);
});
