const test=require("node:test"),assert=require("node:assert/strict");
const {local,validateModel}=require("../app/commands");
const {needsReview}=require("../app/controls/guard");
const {cost}=require("../app/controls/cost");
test("Windows key on its own is a valid safe keypress",()=>{
 for(const raw of ["win","windows","meta","win key","windows key","Win键"]){
  const step={action:"press",text:raw,effect:"none"};
  validateModel([step]);assert.equal(step.text,"meta");
  assert.equal(needsReview(step),false);assert.equal(cost(step,{platform:"win32"}),null);
 }
});
test("ordinary Win-key speech opens the menu locally while other bare modifiers remain invalid",()=>{
 for(const raw of ["按下Win键","按一下Windows键","打开开始菜单","press win key","open start menu"]){
  assert.deepEqual(local(raw,"zh-Hans","win32"),{action:"press",text:"meta"});
 }
 for(const raw of ["ctrl","alt","shift","primary","meta+meta"]){
  assert.throws(()=>validateModel([{action:"press",text:raw,effect:"none"}]),/Unsupported shortcut/);
 }
 assert.equal(local("press meta","en","darwin"),undefined);
});
test("Windows chords still normalize to existing meta combinations",()=>{
 for(const [raw,expected] of [["Win+D","meta+d"],["Win+E","meta+e"],["Win+R","meta+r"],["Win+Tab","meta+tab"]]){
  const step={action:"press",text:raw,effect:"none"};validateModel([step]);assert.equal(step.text,expected);
 }
});
