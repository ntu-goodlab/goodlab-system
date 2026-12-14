import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {missingThesis,parseThesisResult,readThesis,combinedPapers,matchDirectory,relatedPapers,candidatePapers,paperList,authorCards} from '../src/thesis-directory.js';
const data = JSON.parse(readFileSync(new URL('../src/theses.json',import.meta.url)));
test('bibliography has unique records and sourced authors',()=>{
    assert.equal(new Set(data.map(p=>p.id)).size,135);
    assert.equal(data.length,135);
    assert.equal(data.filter(p=>p.author).length,135);
    data.forEach(p=>{
        assert.match(p.id,/^(?:alma)?\d+$/);
        if (p.alma) assert.match(p.alma,/^991[0-9]{11}4786$/);
        else if (p.source !== 'TDR') assert.match(p.handle,/^[a-z0-9]+$/i);
    });
});
test('ambiguous names never get suggestions',()=>{
    const m = {Name_Ch:'陳奕廷',Degree:'Master'};
    assert.deepEqual(candidatePapers(m,[m],data),[]);
    const a = {Name_Ch:'施雨葳',Degree:'Master',Status:'Alumni'};
    assert.deepEqual(candidatePapers(a,[a,a],data),[]);
    assert.equal(candidatePapers(a,[a],data)[0].id,'84534');
});
test('year, author and degree filters combine',()=>{
    const html = paperList(data,'陳奕廷','博士','110');
    assert.match(html,/84379/);
    assert.doesNotMatch(html,/98686/);
});

test('early publications link to SLIM',()=>{
    assert.match(authorCards(data,'羊振中'),/2000 出版/);
    assert.match(authorCards(data,'羊振中'),/alma991017412109704786/);
});
test('2026 graduates link directly to the matching TDR record',()=>{
    for (const [author,id] of [['郭雅薰','103832'],['蔡世勇','103710']]) {
        const card = authorCards(data,author);
        assert.match(card,/2026 年畢業/);
        assert.ok(card.includes('123456789/'+id));
        const row = paperList(data,author,'碩士','114');
        assert.equal(row.split('123456789/'+id).length,3);
        assert.doesNotMatch(row,/undefined/);
    }
});

test('directory groups only reviewed pairs and separates co-advised records',()=>{
    const count = html => html.split('<article').length - 1;
    assert.equal(count(authorCards(data,'')),127);
    assert.equal(count(authorCards(data,'',true)),5);
    for (const name of ['呂濬洋','李偉愷','張景翔']) {
        const html = authorCards(data,name);
        assert.equal(count(html),1);
        assert.match(html,/博士/);
        assert.match(html,/碩士/);
    }
    for (const name of ['陳奕廷','陳介偉']) assert.equal(count(authorCards(data,name)),2);
    assert.equal(authorCards(data,'黃思翰'),'');
});

test('distinguish the two Chen graduates and retain the tentative Lu label',()=>{
    const cards = authorCards(data,'陳奕廷').split('<article').slice(1);
    assert.equal(cards.length,2);
    for (const [id,degree,year] of [['84379','博士',110],['98686','碩士',113]]) {
        const card = cards.find(c=>c.includes('123456789/'+id));
        assert.ok(card.includes('同名不同人') && card.includes(degree+' · '+year+' 學年度'));
    }
    for (const author of ['李偉愷','張景翔']) assert.match(authorCards(data,author),/碩博合列<\/small>/);
    assert.match(authorCards(data,'呂濬洋'),/碩博合列 · 推定/);
});

test('alumni and papers share one grid without duplicating a matched author',()=>{
    const alumni = ['施雨葳','李偉愷','無論文','陳奕廷','陳奕廷'].map((Name_Ch,i)=>({
        Name_Ch,Status:'Alumni',Degree:i===4?'PhD':'Master'
    }));
    const {matches,archive} = matchDirectory(alumni,data);
    assert.deepEqual([...matches.values()].map(rows=>rows.length),[1,2,0,1,1]);
    assert.equal(archive.length,130);
    const html = authorCards(archive,'',false,alumni.map(m=>'<article>'+m.Name_Ch+relatedPapers(m,alumni,data)+'</article>'));
    assert.equal(html.split('施雨葳').length,2);
    assert.equal(html.split('member-directory-grid').length,2);
    assert.match(html,/無論文<\/article>/);
    assert.match(html,/畢業論文/);
    assert.doesNotMatch(html,/待核對/);
    assert.equal(authorCards([], '',false,['only member']).includes('only member'),true);
    const active={...alumni[0],Status:'Active'};
    assert.deepEqual(candidatePapers(active,[active],data),[]);
});

test('manual theses use canonical links, survive combined search and reject unsafe URLs',()=>{
    const Master = readThesis({title:' 示例 ',year:'115',url:'http://tdr.lib.ntu.edu.tw/jspui/handle/123456789/12345?locale=zh'});
    assert.equal(Master.url,'https://tdr.lib.ntu.edu.tw/jspui/handle/123456789/12345');
    assert.equal(readThesis({}),null);
    for (const url of ['javascript:alert(1)','https://example.org','https://hdl.handle.net/11296/abc/extra','']) {
        assert.throws(()=>readThesis({...Master,url}));
    }
    const m={Name_Ch:'測試',Status:'Alumni',Degree:'Master',Theses:{Master}};
    const list=combinedPapers([m],data);
    assert.equal(list.length,136);
    assert.match(paperList(list,'測試','碩士','115'),/123456789\/12345/);
    assert.doesNotMatch(paperList(list,'測試','碩士','115'),/undefined/);
    assert.equal(combinedPapers([{...m,Status:'Active'}],data).length,135);
});
test('degree selection sorts a paired author by selected degree and puts undated members last',()=>{
    const rows = data.filter(p=>['李偉愷','羊振中','郭雅薰'].includes(p.author));
    const html = authorCards(rows,'',false,[{html:'無年份'}],'碩士','asc');
    assert.ok(html.indexOf('羊振中')<html.indexOf('李偉愷') && html.indexOf('李偉愷')<html.indexOf('郭雅薰'));
    assert.ok(html.indexOf('郭雅薰')<html.indexOf('無年份'));
    assert.doesNotMatch(authorCards(rows,'',false,[],'博士'),/郭雅薰/);
});

test('only alumni missing their own degree are queued',()=>{
    const m = {Status:'Alumni', Degree:'PhD'};
    assert.equal(missingThesis(m,[{degree:'碩士'}]),true);
    assert.equal(missingThesis(m,[{degree:'博士'}]),false);
    assert.equal(missingThesis({...m,Status:'Active'},[]),false);
    assert.equal(missingThesis({...m,Degree:'Undergrad'},[]),false);
});
test('import checks affiliation, author, degree and source and only returns thesis fields',()=>{
    const record = {author:'王同學',school:'國立臺灣大學',advisor:'吳忠幟',degree:'碩士',
        year:114,title:'範例',url:'https://hdl.handle.net/11296/example',Role:'Admin'};
    const parse = patch => parseThesisResult(JSON.stringify({...record,...patch}),'王同學','Master');
    assert.deepEqual(parse({}),{year:114,title:record.title,url:record.url});
    for(const x of [{year:2026},{degree:'博士'},{author:'他人'},{school:'別校'},{advisor:'他人'},{url:'javascript:test'}]) assert.throws(()=>parse(x));
});
