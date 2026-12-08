import {referenceGroups} from './shared/reference-values.js';
import {studyImages,bundledImageFiles,validQuestionImage} from './shared/question-images.js';

function element(tag, text, className) {
  const node=document.createElement(tag);
  if(text) node.textContent=text;
  if(className) node.className=className;
  return node;
}
function link(label,url) {
  const node=element('a',label);
  node.href=url; node.target='_blank'; node.rel='noopener noreferrer';
  return node;
}
function button(label,action) {
  const node=element('button',label,'btn secondary small');
  node.type='button'; node.addEventListener('click',action);
  return node;
}
function panel(title,opener) {
  const dialog=element('dialog','','quiz-aid');
  const heading=element('h2',title);
  heading.id='quiz-aid-heading';
  dialog.setAttribute('aria-labelledby',heading.id);
  const header=element('header','','aid-heading');
  const close=button('Close',()=>dialog.close());
  close.autofocus=true;
  header.append(heading,close);
  dialog.append(header);
  document.body.append(dialog);
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();dialog.close();}
  });
  dialog.addEventListener('close',()=>{
    dialog.remove();
    if(opener.isConnected) opener.focus({preventScroll:true});
  },{once:true});
  return dialog;
}

export function openReferenceValues(opener) {
  const dialog=panel('Reference values',opener);
  const search=element('input');
  search.type='search'; search.placeholder='Find a test, e.g. potassium or TSH';
  search.setAttribute('aria-label','Find a test');
  const content=element('div','','aid-scroll');
  const note=element('p','Common adult study intervals. Use any range supplied with the case. Age, pregnancy and assay can change interpretation.','aid-note');
  const groups=element('div');
  const status=element('span','','aid-sr');
  status.setAttribute('role','status');
  function filter() {
    const query=search.value.trim().toLocaleLowerCase();
    groups.replaceChildren(); let count=0;
    for(const group of referenceGroups) {
      const rows=group.rows.filter(([name,,aliases])=>[name,aliases,group.title].join(' ').toLowerCase().includes(query));
      if(!rows.length) continue;
      count+=rows.length;
      const section=element('section','','range-group');
      section.append(element('h3',group.title));
      const table=element('table'); table.setAttribute('aria-label',group.title);
      const body=element('tbody');
      for(const [name,interval] of rows) {
        const row=body.insertRow(); const th=element('th',name); th.scope='row';
        row.append(th,element('td',interval));
      }
      table.append(body); section.append(table,link(group.source,group.url)); groups.append(section);
    }
    status.textContent=count+' matching tests';
    if(!count)groups.append(element('p','No matching test. Try another name or abbreviation.'));
    content.scrollTop=0;
  }
  search.addEventListener('input',filter); filter();
  content.append(note,groups);
  dialog.append(search,status,content); dialog.showModal();
}

function imageFigure(item,onFailure) {
  const frame=element('div','','image-pixels');
  const img=element('img');
  img.alt=item.alt; img.referrerPolicy='no-referrer'; img.decoding='async';
  img.addEventListener('error',()=>onFailure(frame),{once:true});
  if (item.url==='ecg-twelve') frame.classList.add('trace-only');
  img.src=Object.hasOwn(studyImages,item.url)?new URL('./'+bundledImageFiles[item.url],import.meta.url).href:item.url;
  frame.append(img);
  return frame;
}

function viewImage(item,opener,index,total) {
  const dialog=panel('Image '+(index+1)+' of '+total,opener);
  dialog.classList.add('image-dialog');
  const stage=element('div','','image-stage'); stage.tabIndex=0;
  stage.setAttribute('role','region'); stage.setAttribute('aria-label','Image viewport. Scroll to pan when enlarged.');
  const tools=element('div','','image-tools');
  const credits=element('details','','image-credit');
  credits.append(element('summary','Image credit and source'),element('p',item.credit),link('Source image',item.sourceUrl),document.createTextNode(' · '),link(item.license,item.licenseUrl));
  let zoom=1, frame, pinch=null;
  const fit=button('Fit',()=>setZoom(1));
  const out=button('−',()=>setZoom(zoom/2)); out.setAttribute('aria-label','Zoom out');
  const plus=button('+',()=>setZoom(zoom*2)); plus.setAttribute('aria-label','Zoom in');
  const level=element('output'); level.setAttribute('aria-label','Image zoom');
  function setZoom(next,x,y) {
    const bounds=stage.getBoundingClientRect(),before=frame.getBoundingClientRect();
    x??=bounds.left+bounds.width/2; y??=bounds.top+bounds.height/2;
    const fx=(x-before.left)/before.width,fy=(y-before.top)/before.height;
    zoom=Math.max(1,Math.min(8,next));
    frame.style.width=(zoom*100)+'%';
    frame.style.setProperty('--zoom',String(zoom));
    level.textContent=Number(zoom.toFixed(1))+'×'; out.disabled=fit.disabled=zoom===1;plus.disabled=zoom===8;
    if(zoom===1){stage.scrollTo(0,0);return;}
    const after=frame.getBoundingClientRect();
    stage.scrollBy(after.left+fx*after.width-x,after.top+fy*after.height-y);
  }
  const distance=(a,b)=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
  stage.addEventListener('touchstart',event=>{
    if(event.touches.length!==2||tools.hidden)return;
    const [a,b]=event.touches;
    pinch={distance:distance(a,b),zoom};
    event.preventDefault();
  },{passive:false});
  stage.addEventListener('touchmove',event=>{
    if(!pinch||event.touches.length!==2)return;
    const [a,b]=event.touches;
    event.preventDefault();
    if(pinch.distance)setZoom(pinch.zoom*distance(a,b)/pinch.distance,(a.clientX+b.clientX)/2,(a.clientY+b.clientY)/2);
  },{passive:false});
  for(const name of ['touchend','touchcancel'])stage.addEventListener(name,()=>{pinch=null;});
  stage.addEventListener('dblclick',event=>{
    if(!tools.hidden)setZoom(zoom>1?1:2,event.clientX,event.clientY);
  });
  function load() {
    frame=imageFigure(item,()=>{
      stage.replaceChildren(element('p','Image unavailable. Check your connection or open the source below.'),button('Retry image',load));
      tools.hidden=true;
    });
    frame.querySelector('img').addEventListener('load',()=>{
      const image=frame.querySelector('img');
      const ratio=image.naturalWidth/(image.naturalHeight-(item.url==='ecg-twelve'?608:0));
      frame.style.setProperty('--image-ratio',String(ratio));
    });
    stage.replaceChildren(frame);tools.hidden=false;setZoom(1);
  }
  tools.append(fit,out,level,plus);
  dialog.append(stage,tools,credits);dialog.showModal();load();
}

export function showQuestionImages(container,images=[]) {
  if(!Array.isArray(images)) return;
  for(const [index,raw] of images.entries()) {
    if(!validQuestionImage(raw)) continue;
    const item=Object.hasOwn(studyImages,raw.url)?studyImages[raw.url]:raw;
    const opener=element('button','','image-preview');
    opener.type='button';opener.setAttribute('aria-haspopup','dialog');
    opener.setAttribute('aria-label','Enlarge image '+(index+1)+': '+item.alt);
    const thumb=imageFigure(item,frame=>frame.replaceChildren(element('span','Preview unavailable')));
    opener.append(thumb,element('span','Image '+(index+1)+' · Enlarge','image-label'));
    opener.addEventListener('click',()=>viewImage(item,opener,index,images.length));
    container.append(opener);
  }
}
