import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import * as core from '../core.js';
import * as db from '../db.js';

async function until(check) {
  for (let i=0;i<100;i++) {
    if (check()) return;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail('UI did not finish updating');
}
test('team selector disables unused fields and saves only active members through the actual form', async t => {
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const source=await readFile(new URL('../app.js',import.meta.url),'utf8');
  const dom=new JSDOM(html,{url:'http://localhost',runScripts:'outside-only'});
  t.after(()=>dom.window.close());
  const {window}=dom, document=window.document;
  // JSDOM has no native dialog UI; only supply the platform open/close methods.
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
  Object.assign(window,core,{db});
  window.eval(source.replace(/^import .*;\r?$/gm,''));
  const $=id=>document.getElementById(id);
  await until(()=>$('empty-state').hidden===false);
  const fields=[...document.querySelectorAll('[name=member]')];
  const select=count=>{ $('member-count').value=String(count); $('member-count').dispatchEvent(new window.Event('change')); };
  const submit=async id=>{ $(id).dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true})); await until(()=>!$('create-submit').disabled); };
  for (const count of [3,2,4]) {
    $('new-save').click();
    assert.equal($('member-count').value,'4');
    assert.ok(fields.every(field=>field.required&&!field.disabled));
    fields.forEach((field,i)=>field.value=['甲','乙','丙','丁'][i]);
    select(count);
    assert.deepEqual(fields.map(field=>field.disabled),fields.map((_,i)=>i>=count));
    assert.deepEqual(fields.map(field=>field.required),fields.map((_,i)=>i<count));
    // Disabled fields may still contain names from the 4-person selection; never save those names.
    $('new-name').value=`UI ${count}人`;
    assert.equal($('create-form').checkValidity(),true);
    await submit('create-form');
    assert.equal($('create-dialog').open,false);
    const save=(await db.listSaves()).find(save=>save.name===`UI ${count}人`);
    assert.deepEqual(save.members,['甲','乙','丙','丁'].slice(0,count));
    assert.equal($('members').children.length,count);
    $('qty-0').value=String(count+1);
    await submit('round-form');
    assert.equal((await db.getSave(save.id)).next[0],1);
    assert.equal($('next-0').textContent,'下一位乙');
    assert.equal(document.querySelectorAll('#totals-table tbody tr').length,count);
    assert.ok(document.querySelector('.compact-preview').textContent.includes('證明：甲×2、乙'));
    if (count<4) assert.ok(!document.querySelector('.compact-preview').textContent.includes('丁'));
    $('restart').click();
    assert.equal($('restart-name').value,`UI ${count}人（第2局）`);
    $('cancel-restart').click();
    assert.equal($('restart-dialog').open,false);
    const previous=await db.getSave(save.id);
    $('restart').click();
    await submit('restart-form');
    const restarted=(await db.listSaves()).find(s=>s.name===$('save-name').textContent);
    assert.notEqual(restarted.id,save.id);
    assert.deepEqual(restarted.members,save.members);
    assert.equal(restarted.count,0);
    assert.equal($('next-0').textContent,'下一位甲');
    assert.equal($('last-round').hidden,true);
    assert.deepEqual(await db.getSave(save.id),previous);
    assert.equal((await db.latestRound(save.id)).qty[0],count+1);
    $('qty-0').value='1';
    $('draw-mode').click();
    assert.match($('preview-0').textContent,/骰 1 份/);
    assert.equal($('record-round').textContent,'擲骰並存檔');
    await submit('round-form');
    assert.equal($('draw-mode').checked,false);
    assert.match($('last-round').textContent,/骰中/);
    const rolled=await db.latestRound(restarted.id);
    const winner=rolled.winners[0][0];
    assert.match(document.querySelector('.compact-preview').textContent,new RegExp('骰'+save.members[winner]));
    $('qty-0').value=String(count-1);
    await submit('round-form');
    const after=await db.getSave(restarted.id);
    assert.deepEqual(after.totals[0],Array(count).fill(1));
    assert.equal(after.count,2);
  }
});
