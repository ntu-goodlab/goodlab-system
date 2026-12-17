import test from 'node:test';
import assert from 'node:assert/strict';
import {canDemo} from '../src/demo-entry.js';

test('student demo requires current active approved admin identity', () => {
    const member = {Status:'Active', Role:'Admin'};
    const state = {uid:'a', role:'Admin', status:'ready', member};
    const app = {currentUser:{uid:'a'}, currentRole:'Admin', _approvedState:state};
    assert.ok(canDemo(app));
    for (const change of [{currentUser:null}, {currentUser:{uid:'b'}}, {currentRole:'User'},
        {currentRole:'Guest'}, {_approvedState:null}]) assert.ok(!canDemo({...app,...change}));
    for (const change of [{status:'checking'}, {role:'User'}, {member:null},
        {member:{...member,Status:'Inactive'}}, {member:{...member,Role:'User'}}])
        assert.ok(!canDemo({...app,_approvedState:{...state,...change}}));
});
