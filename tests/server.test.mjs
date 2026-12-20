import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePassword,seal,unseal,ageSeconds} from '../src/server-vault.js';
test('generated values have four groups at requested lengths',()=>{
    for(const size of [32,64])for(let i=0;i<100;i++){
        const p=generatePassword(size);
        assert.equal(p.length,size);
        for(const r of [/[a-z]/,/[A-Z]/,/[0-9]/,/[^a-z0-9]/i])assert.match(p,r);
    }
    assert.throws(()=>generatePassword(8));
});
test('vault binds both slots to host, UID, member and Windows account',async()=>{
    const owner={host:'177',uid:'u',student:'A',account:'labtest177'}, phrase='a simulated long secret phrase';
    const slots={current:generatePassword(32),pending:generatePassword(64)};
    const a=await seal(phrase,owner,slots),b=await seal(phrase,owner,slots);
    assert.equal(a.box.length,192);assert.notEqual(a.box,b.box);
    assert.deepEqual(await unseal(phrase,owner,a),slots);
    for (const k of Object.keys(owner))await assert.rejects(unseal(phrase,{...owner,[k]:'x'},a));
    await assert.rejects(unseal(phrase+'x',owner,a));
    await assert.rejects(unseal(phrase,owner,{...a,box:a.box.split('').reverse().join('')}));
    await assert.rejects(seal('short',owner,slots));
});
test('missing, stale or future reports never look live',()=>{
    assert.equal(ageSeconds(undefined),Infinity);
    assert.equal(ageSeconds({toMillis:()=>1000},181000),180);
    assert.equal(ageSeconds({toMillis:()=>31000},0),Infinity);
});

import {validAccount,sameStudent} from '../src/server-identity.js';
test('canonical Windows name rejects blank, reserved, Unicode and invalid names',()=>{
    for(const v of ['', ' ', '王同學','auo1','guest','administrator','end.', 'new name', 'x'.repeat(21)]) assert.equal(validAccount(v),false);
    for(const v of ['r10000001','lab.test-02','a_1']) assert.equal(validAccount(v),true);
});
test('doctoral transfer checks recorded history, not just a matching name',()=>{
    const m={Student_ID:'d10000001',Previous_Student_IDs:['r10000001']};
    assert.ok(sameStudent(m,'r10000001'));
    assert.ok(sameStudent(m,'d10000001'));
    assert.equal(sameStudent(m,'r10000002'),false);
});

test('preview requests reserve one name until all applications are returned',async()=>{
    const {bookSlot,reviewSlot}=await import('../src/server-preview-flow.js');
    const pending=bookSlot({},'177',' R10000001 ');
    assert.equal(pending.name,'r10000001');
    assert.deepEqual(reviewSlot(pending,'177',false),{});
    assert.throws(()=>bookSlot(pending,'next','different'));
    const done=reviewSlot(pending,'177',true);
    assert.throws(()=>reviewSlot(done,'177',true));
    const again=bookSlot(done,'next',done.name);
    assert.deepEqual(reviewSlot(again,'next',false),done);
    assert.equal(reviewSlot(again,'next',true).next,'linked');
    for(const name of ['','中文','auo1','administrator','labtest177'])assert.throws(()=>bookSlot({},'177',name));
    assert.throws(()=>bookSlot({},'176','r10000001'));
});

test('report health separates missing heartbeats from viewer and service connection issues',async()=>{
    const {reportHealth}=await import('../src/server-health.js');
    const now=Date.now();
    const state=(age,extra={},online=true)=>reportHealth({enabled:true,summary:{at:new Date(now-age*1000).toISOString()},...extra},online,now);
    for (const age of [89,90,130,180,300,599]) assert.equal(state(age).kind,'recent');
    assert.equal(state(600).kind,'previous');
    assert.equal(state(1799).kind,'previous');
    assert.ok(state(1799).display);
    assert.equal(state(1800).kind,'missing');
    assert.ok(!state(1800).display);
    assert.equal(state(3600,{},false).title,'本機離線');
    assert.ok(!state(3600,{cached:true}).display);
    assert.equal(state(250,{},false).kind,'unknown');
    assert.equal(state(250,{cached:true}).kind,'waiting');
    assert.equal(state(3,{error:true}).kind,'unknown');
    assert.equal(state(-35).kind,'unknown');
    assert.equal(state(250,{enabled:false}).kind,'disabled');
    assert.equal(state(250,{summary:null}).kind,'waiting');
    assert.equal(state(0).kind,'recent');
});

test('disk usage aggregates per owner and sorts again for each chosen volume',async()=>{
 const {diskUsage,diskSize}=await import('../src/server-storage.js');
 const volumes=['C:','E:'].map(drive=>({drive,total:200,free:30}));
 const users=[{account:'Aa',drive:'C:',used:1,skipped:1},{account:'aa',drive:'E:',used:100,skipped:0},{account:'bb',drive:'C:',used:50,skipped:0}];
 const data=JSON.stringify({volumes,users});
 const result=diskUsage(data);
 assert.equal(result.ranked[0].used,101);
 assert.equal(result.ranked[0].skipped,1);
 assert.equal(diskUsage(data,'C:').ranked[0].account,'bb');
 assert.equal(diskUsage(data,'E:').ranked.length,1);
 assert.equal(diskSize(0),'0 GiB');
 assert.throws(()=>diskUsage(data,'D:'));
 assert.throws(()=>diskUsage(JSON.stringify({volumes,users:[{...users[0],account:'C:/private.txt'}]})));
 assert.throws(()=>diskUsage(JSON.stringify({volumes,users:[{...users[0],used:-1}]})));
});

test('RAM share uses host memory, retains capacity and distinguishes small allocations from zero',async()=>{
    const {ramUsage}=await import('../src/server-health.js');
    assert.equal(ramUsage(34100,1113475),'RAM 3.1%（33.3 GiB）');
    assert.equal(ramUsage(699,1113475),'RAM <0.1%（0.7 GiB）');
    assert.equal(ramUsage(8,1113475),'RAM <0.1%（8 MiB）');
    assert.equal(ramUsage(0,1113475),'RAM 0.0%（0.0 GiB）');
    assert.equal(ramUsage(1024,2048),'RAM 50.0%（1.0 GiB）');
    assert.equal(ramUsage(1024,0),'RAM 1.0 GiB');
    assert.equal(ramUsage(1024,undefined),'RAM 1.0 GiB');
    assert.equal(ramUsage(undefined,1024),'RAM —');
});

test('confirmed report is timed from receipt on a slow browser without extending stale visibility',async()=>{
    const {reportAgeSeconds,reportHealth}=await import('../src/server-health.js');
    const receivedAt=1000000;
    const at={toMillis:()=>receivedAt+35000};
    const host={enabled:true,receivedAt,summary:{at}};
    assert.equal(reportHealth(host,true,receivedAt).kind,'recent');
    assert.equal(reportAgeSeconds(host,at,receivedAt+15000),15);
    assert.equal(reportHealth(host,true,receivedAt+600000).kind,'previous');
    assert.equal(reportHealth(host,true,receivedAt+1800000).kind,'missing');
    assert.equal(reportAgeSeconds(host,at,receivedAt+180000),180);
    assert.equal(reportHealth({...host,cached:true},true,receivedAt).kind,'waiting');
    assert.equal(reportHealth({...host,summary:{at:{toMillis:()=>receivedAt+61000}}},true,receivedAt).kind,'unknown');
    assert.equal(reportHealth({...host,summary:{at:{toMillis:()=>receivedAt-1801000}}},true,receivedAt).kind,'missing');
    assert.equal(ageSeconds(at,receivedAt),Infinity);
});

test('RAM bars use raw shares independently of rounded labels',async()=>{
    const {ramMetrics}=await import('../src/server-health.js');
    assert.equal(ramMetrics(8192,32768).share,25);
    assert.equal(ramMetrics(512,1024000).share,0.05);
    assert.equal(ramMetrics(0,1024).share,0);
    assert.equal(ramMetrics(1,0).share,undefined);
});
