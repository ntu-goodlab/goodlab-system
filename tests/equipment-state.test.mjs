import test from 'node:test';
import assert from 'node:assert/strict';
import {equipmentState} from '../src/equipment-state.js';
test('maintenance considers all open issues and never infers availability from text',()=>{
    const device={Instrument_ID:'a', Is_Active:true};
    const reports=['limited','stopped','available'].map(Use_State=>({Instrument_ID:'a',Status:'Open',Use_State}));
    assert.equal(equipmentState(device,reports),'暫停使用');
    reports[1].Status='Closed';
    assert.equal(equipmentState(device,reports),'限制使用');
    reports[0].Status='Closed';
    assert.equal(equipmentState(device,reports),'可使用（追蹤中）');
    delete reports[2].Use_State;
    assert.equal(equipmentState(device,reports),'維修中，請先確認');
    assert.equal(equipmentState(device,[],false),'狀態待確認');
    assert.equal(equipmentState(device,[]),'正常運作');
    assert.equal(equipmentState({...device,Is_Active:false},[]),'報廢停用');
});
