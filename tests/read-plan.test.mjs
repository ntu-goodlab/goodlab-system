import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readPlan,logScope,keepUntil} from '../src/read-plan.js';

test('only admins load weekly reports on overview, directory and rotation remain shared',()=>{
    const sizes={instruments:40,members:36,member_directory:36,inventory:188,logs:139,accounting:222,duty_records:16,
        duty_assignments:15,duty_rotation:1,routines:18,public_routines:18,bulletins:5,public_bulletins:5,
        inventory_status:1,access_requests:1};
    for(const role of ['User','Admin']){
        const plan=readPlan(role,'overview');
        for (const key of ['inventory','projects','employments']) assert.ok(!plan.has(key));
        assert.ok(plan.has('duty_rotation'));
        assert.equal([...plan].reduce((total,k)=>total+sizes[k],0),role==='Admin'?493:92);
        assert.deepEqual([...readPlan(role,'servers')],role==='Admin'?['access_requests']:[]);
        assert.ok(readPlan(role,'logs').has('instruments'));
        assert.ok(readPlan(role,'instruments').has('logs'));
        assert.ok(readPlan(role,'servers',{invited:true}).has('duty_records'));
    }
});
test('admin overview loads both summaries, full member transfer remains on demand',()=>{
    const plan=readPlan('Admin','overview');
    assert.ok(plan.has('logs')&&plan.has('instruments')&&plan.has('accounting'));
    assert.ok(!readPlan('Admin','members').has('accounting'));
    const m=readPlan('Admin','members',{migration:true});
    for(const key of ['members','logs','instruments','accounting','duty_records','duty_assignments','employments','bulletins'])assert.ok(m.has(key));
    assert.equal(logScope('logs','Open'),'Open');
    assert.equal(logScope('instruments','Closed'),'All');
    assert.equal(logScope('logs','All'),'All');
});
test('do not retain listeners on auth change or ever extend their grace period',()=>{
    assert.equal(keepUntil('members',false,0),90000);
    assert.equal(keepUntil('members',false,50000,90000),90000);
    assert.equal(keepUntil('members',true,200,90000),0);
    for(const page of ['overview','duty','members','accounting','employment','servers','logs']){
        const options={migration:true};
        assert.equal(readPlan('Guest',page,options).size,0);
        for(const key of ['members','access_requests','accounting','employments','duty_events'])
            assert.ok(!readPlan('User',page,options).has(key));
    }
});

test('only an active admin invoice lookup adds inventory and instrument data', () => {
    for (const page of ['accounting', 'overview']) {
        assert.ok(!readPlan('Admin', page).has('inventory'));
        const plan = readPlan('Admin', page, { invoiceLookup: true });
        assert.ok(plan.has('inventory') && plan.has('instruments'));
        for (const role of ['User', 'Guest', 'Anonymous']) {
            assert.deepEqual(readPlan(role, page, { invoiceLookup:true }), readPlan(role, page));
        }
    }
    assert.ok(!readPlan('Admin', 'servers', { invoiceLookup:true }).has('inventory'));
});
