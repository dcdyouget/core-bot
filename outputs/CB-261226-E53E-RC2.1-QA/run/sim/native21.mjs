import {makeHarness} from '../auto-src/core-bot/tests/orchestration-harness.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
const worker=async(h,x={})=>(await h.workerManager.dispatchWorker({title:"QA21",mandate:"inspect",projectId:"proj-econtrol",...x})).task;
const actions=(h,id,action)=>h.workerManager.recover({agentId:"bot-main",taskId:id,action});
test('A06 standard lifecycle and protection',async t=>{
 const h=await makeHarness(t);let z=await worker(h),state=()=>h.eventStore.getTask(z.id).lifetime;
 await assert.rejects(actions(h,z.id,'temporary'));await h.completeWorker(z.id,"ok-A06");
 const prior=state();await actions(h,z.id,'temporary');const tmp=state();await actions(h,z.id,'keep');const keep=state();
 console.log(JSON.stringify({task:z.id,worker:z.workerAgentId,prior,tmp,keep}));assert.deepEqual([tmp,keep],['temporary','standard']);
 const pr=await worker(h,{lifetime:'persistent'});await h.completeWorker(pr.id,'protected');await assert.rejects(actions(h,pr.id,'temporary'));
 const ghost=await worker(h);await h.completeWorker(ghost.id,'safe');const a=h.workerAgents.get(ghost.workerAgentId);delete a.metadata['coreBot.role'];await assert.rejects(actions(h,ghost.id,'temporary'));
});
test('Q08 source and new review ID are independent',async t=>{
 const h=await makeHarness(t);const x=await worker(h);await h.completeWorker(x.id,'Q08 snapshot QA21');const before=h.eventStore.getProjection().tasks.map(t=>t.id);
 const original=h.eventStore.getTask(x.id),snap=await actions(h,x.id,'snapshot');
 let after=h.eventStore.getProjection().tasks.filter(t=>!before.includes(t.id));
 const select=t=>({id:t.id,run:t.runId,worker:t.workerAgentId,source:t.sourceTaskId,status:t.status,readonly:t.readOnly,summary:t.summary});
 console.log(JSON.stringify({source:select(original),response:Object.keys(snap),newTasks:after.map(select)}));assert.equal(after.length,1);assert.notEqual(after[0].id,x.id);assert.deepEqual(original,h.eventStore.getTask(x.id));
})
