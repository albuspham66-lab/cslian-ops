'use strict';
/* ===================== helpers ===================== */
const $=s=>document.querySelector(s);
const ext=n=>((n.match(/\.([^.\/\\]+)$/)||[])[1]||'').toLowerCase();
const base=n=>n.replace(/\.[^.\/\\]+$/,'');
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const fmtSize=b=>b<1024?b+' B':b<1048576?(b/1024).toFixed(1)+' KB':(b/1048576).toFixed(1)+' MB';
const tick=()=>new Promise(r=>setTimeout(r,0));
function toast(m,ms){const t=$('#toast');t.textContent=m;t.style.display='block';clearTimeout(toast._t);toast._t=setTimeout(()=>t.style.display='none',ms||3200);}
const _lib={};
function b64text(id){const b=atob(document.getElementById(id).textContent.trim());const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return new TextDecoder().decode(u);}
function runLib(id){const s=document.createElement('script');s.textContent=b64text(id);document.head.appendChild(s);s.remove();}
function lib(name){
  if(_lib[name])return _lib[name];
  return _lib[name]=(async()=>{
    await tick();
    if(name==='xlsx'){runLib('lib-xlsx');return window.XLSX;}
    if(name==='mammoth'){runLib('lib-mammoth');return window.mammoth;}
    if(name==='pdflib'){runLib('lib-pdflib');return window.PDFLib;}
    if(name==='jszip'){runLib('lib-jszip');return window.JSZip;}
    if(name==='pdfmake'){runLib('lib-pdfmake');runLib('lib-vfs');return window.pdfMake;}
    if(name==='pdfjs'){runLib('lib-pdfjs');
      const url=URL.createObjectURL(new Blob([b64text('lib-pdfworker')],{type:'text/javascript'}));
      window.pdfjsLib.GlobalWorkerOptions.workerSrc=url;return window.pdfjsLib;}
    throw new Error('Unknown library '+name);
  })();
}
const FTYPE={pdf:['PDF','#e5484d'],docx:['DOC','#2b6cd4'],doc:['DOC','#2b6cd4'],xlsx:['XLS','#1f9d62'],xls:['XLS','#1f9d62'],ods:['ODS','#1f9d62'],csv:['CSV','#16a085'],tsv:['TSV','#16a085'],json:['JSON','#c98a1a'],txt:['TXT','#6c7592'],jpg:['IMG','#8e5cf0'],jpeg:['IMG','#8e5cf0'],png:['IMG','#8e5cf0'],webp:['IMG','#8e5cf0'],gif:['IMG','#8e5cf0'],bmp:['IMG','#8e5cf0'],avif:['IMG','#8e5cf0'],html:['HTML','#d9642b'],md:['MD','#6c7592'],zip:['ZIP','#6c7592']};
const EXCEL=['xlsx','xls','xlsm','ods','csv','tsv'];
const IMGS=['jpg','jpeg','png','webp','gif','bmp','avif'];
function safeName(n){return n.replace(/[\\\/:*?"<>|]+/g,'_').trim()||'file';}
function textBlob(t,type){return new Blob([t],{type:(type||'text/plain')+';charset=utf-8'});}
function canvasBlob(c,type,q){return new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(new Error('Canvas export failed (image too large?)')),type,q));}

/* ---- page ranges: "1-3,5,last" -> [[0,1,2],[4],[n-1]] ---- */
function parseRanges(str,n){
  str=(str||'').trim().toLowerCase();
  if(!str||str==='all')return [Array.from({length:n},(_,i)=>i)];
  const out=[];
  for(const part of str.split(/[,;]+/)){
    const p=part.trim();if(!p)continue;
    const m=p.match(/^(\d+|last)?\s*(?:-\s*(\d+|last)?)?$/);
    if(!m||(!m[1]&&!m[2]))throw new Error('Invalid page range: "'+p+'"');
    const num=v=>v==='last'?n:parseInt(v,10);
    let a,b;
    if(p.indexOf('-')<0){a=b=num(m[1]);}else{a=m[1]?num(m[1]):1;b=m[2]?num(m[2]):n;}
    if(a<1||b<1||a>n||b>n)throw new Error('Page '+(a<1||a>n?a:b)+' is out of range (this PDF has '+n+' pages)');
    if(a>b)throw new Error('Invalid page range: "'+p+'"');
    const r=[];for(let i=a;i<=b;i++)r.push(i-1);out.push(r);
  }
  if(!out.length)throw new Error('No pages selected');
  return out;
}

/* ===================== spreadsheet readers ===================== */
async function readWB(file,o){
  const X=await lib('xlsx');const e=ext(file.name);
  if(e==='csv'||e==='tsv'||e==='txt'){
    let text=await file.text();if(text.charCodeAt(0)===0xFEFF)text=text.slice(1);
    const wb=X.read(text,{type:'string',raw:true,FS:(o&&o.delim&&o.delim!=='auto')?o.delim:undefined});
    if(!o||o.detect!==false){ // numbers: keep leading zeros / long ids as text
      for(const n of wb.SheetNames){const ws=wb.Sheets[n];
        for(const k in ws){if(k[0]==='!')continue;const c=ws[k];
          if(c.t==='s'&&/^-?\d+(\.\d+)?$/.test(c.v)&&!/^-?0\d/.test(c.v)&&c.v.replace(/[-.]/g,'').length<15){c.t='n';c.v=parseFloat(c.v);delete c.w;}}}
    }
    return wb;
  }
  return X.read(await file.arrayBuffer(),{type:'array',cellDates:true});
}
function sheetAOA(X,ws){return X.utils.sheet_to_json(ws,{header:1,raw:false,defval:'',blankrows:true});}
function trimAOA(a){
  while(a.length&&a[a.length-1].every(v=>v===''))a.pop();
  let mc=0;a.forEach(r=>{for(let i=r.length-1;i>=0;i--){if(r[i]!==''){mc=Math.max(mc,i+1);break;}}});
  return a.map(r=>{const x=r.slice(0,mc);while(x.length<mc)x.push('');return x;});
}

/* ===================== PDF text extraction (pdf.js) ===================== */
async function pdfOpen(file){
  const P=await lib('pdfjs');
  try{return await P.getDocument({data:new Uint8Array(await file.arrayBuffer())}).promise;}
  catch(e){if(e&&e.name==='PasswordException')throw new Error('PDF is password protected');throw e;}
}
async function pdfStructure(file,onProg){
  const doc=await pdfOpen(file);const pages=[];const hs=[];let chars=0;
  for(let p=1;p<=doc.numPages;p++){
    const page=await doc.getPage(p);const tc=await page.getTextContent();
    const its=tc.items.filter(i=>typeof i.str==='string'&&i.str.trim()!=='').map(i=>({s:i.str,x:i.transform[4],y:i.transform[5],w:i.width,h:Math.abs(i.transform[3])||i.height||10}));
    its.sort((a,b)=>b.y-a.y||a.x-b.x);
    const lines=[];
    for(const it of its){
      let L=lines[lines.length-1];
      if(!L||Math.abs(L.y-it.y)>Math.max(2,0.45*Math.max(L.h,it.h))){L={y:it.y,h:it.h,its:[]};lines.push(L);}
      L.its.push(it);L.h=Math.max(L.h,it.h);
    }
    for(const L of lines){
      L.its.sort((a,b)=>a.x-b.x);L.cells=[];let cur=null,prev=null;
      for(const it of L.its){
        chars+=it.s.length;hs.push(it.h);
        const gap=prev?it.x-(prev.x+prev.w):0;
        if(!cur||gap>Math.max(6,0.8*L.h)){cur={x:it.x,t:it.s};L.cells.push(cur);}
        else{cur.t+=((gap>0.12*L.h&&!/\s$/.test(cur.t)&&!/^\s/.test(it.s))?' ':'')+it.s;}
        prev=it;
      }
      L.text=L.cells.map(c=>c.t.trim()).join(' ');
    }
    pages.push(lines);
    if(onProg)onProg(p/doc.numPages);
  }
  if(chars<10)throw new Error('No text layer found — this looks like a scanned PDF (OCR is not supported in the browser).');
  hs.sort((a,b)=>a-b);const body=hs[Math.floor(hs.length/2)]||10;
  const blocks=[];
  pages.forEach((lines,pi)=>{
    blocks.push({t:'page',n:pi+1});
    let i=0;let para=null,lastY=null,lastH=null;
    const flush=()=>{if(para){blocks.push({t:'p',text:para});para=null;}};
    while(i<lines.length){
      const L=lines[i];
      if(L.cells.length>=2){ // table candidate: run of >=2 multi-cell lines
        let j=i;while(j<lines.length&&lines[j].cells.length>=2)j++;
        const xs=[];for(let k=i;k<j;k++)lines[k].cells.forEach(c=>xs.push(c.x));
        xs.sort((a,b)=>a-b);const anchors=[];
        xs.forEach(x=>{if(!anchors.length||x-anchors[anchors.length-1]>8)anchors.push(x);});
        let maxCells=0;for(let k=i;k<j;k++)maxCells=Math.max(maxCells,lines[k].cells.length);
        if(j-i>=2&&anchors.length<=maxCells+1){
          flush();
          const rows=[];
          for(let k=i;k<j;k++){
            const row=new Array(anchors.length).fill('');
            lines[k].cells.forEach(c=>{let a=0;for(let q=0;q<anchors.length;q++){if(anchors[q]<=c.x+8)a=q;}row[a]=(row[a]?row[a]+' ':'')+c.t.trim();});
            rows.push(row);
          }
          blocks.push({t:'table',rows});i=j;lastY=null;continue;
        }
      }
      const txt=L.text;const ratio=L.h/body;
      if(ratio>=1.2&&txt.length<130){flush();blocks.push({t:'h',l:ratio>=1.8?1:ratio>=1.4?2:3,text:txt});lastY=null;i++;continue;}
      if(/^[•▪●○◦·‣∙–-]\s+/.test(txt)){flush();blocks.push({t:'li',text:txt.replace(/^[•▪●○◦·‣∙–-]\s+/,'')});lastY=null;i++;continue;}
      if(para!==null&&lastY!==null&&(lastY-L.y)<=1.7*Math.max(lastH,L.h)){para+=(/-$/.test(para)?'':' ')+txt;}
      else{flush();para=txt;}
      lastY=L.y;lastH=L.h;i++;
    }
    flush();
  });
  return {blocks,pages:pages.length};
}
function blocksToTxt(blocks,o){
  const out=[];
  blocks.forEach(b=>{
    if(b.t==='page'){if(o.markers&&b.n>1)out.push('\n----- Page '+b.n+' -----\n');}
    else if(b.t==='sheet')out.push('\n=== '+b.name+' ===\n');
    else if(b.t==='h')out.push('\n'+b.text.toUpperCase()+'\n');
    else if(b.t==='p')out.push(b.text+'\n');
    else if(b.t==='li')out.push('  - '+b.text);
    else if(b.t==='table')out.push(b.rows.map(r=>r.join('\t')).join('\n')+'\n');
  });
  return out.join('\n').replace(/\n{3,}/g,'\n\n').trim()+'\n';
}
const mdc=s=>String(s).replace(/\|/g,'\\|').replace(/\r?\n/g,' ');
function mdTable(rows){
  if(!rows.length)return '';const w=Math.max(...rows.map(r=>r.length));
  const norm=rows.map(r=>{const x=r.map(mdc);while(x.length<w)x.push('');return x;});
  return '| '+norm[0].join(' | ')+' |\n| '+norm[0].map(()=>'---').join(' | ')+' |\n'+norm.slice(1).map(r=>'| '+r.join(' | ')+' |').join('\n');
}
function blocksToMd(blocks,o,title){
  const out=[];if(title)out.push('# '+title);
  blocks.forEach(b=>{
    if(b.t==='page'){if(o.markers&&b.n>1)out.push('---');}
    else if(b.t==='sheet')out.push('## '+b.name);
    else if(b.t==='h')out.push('#'.repeat(b.l+(title?1:0))+' '+b.text);
    else if(b.t==='p')out.push(b.text.replace(/([*_`])/g,'\\$1'));
    else if(b.t==='li')out.push('- '+b.text);
    else if(b.t==='table')out.push(mdTable(b.rows));
  });
  return out.join('\n\n').replace(/\n\n- /g,'\n- ').replace(/(\n- [^\n]*)\n\n(?=- )/g,'$1\n')+'\n';
}
const HTML_CSS='body{font:15px/1.6 "Segoe UI",system-ui,Arial,sans-serif;max-width:920px;margin:32px auto;padding:0 20px;color:#1c2030}h1,h2,h3{line-height:1.25;margin:1.4em 0 .5em}table{border-collapse:collapse;margin:14px 0;width:100%;font-size:14px}th,td{border:1px solid #c9cedb;padding:6px 9px;text-align:left;vertical-align:top}th{background:#eef1f8}img{max-width:100%}hr{border:0;border-top:1px solid #d6dae6;margin:28px 0}';
function wrapHtml(title,body){return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>'+HTML_CSS+'</style></head><body>\n'+body+'\n</body></html>\n';}
function blocksToHtml(blocks,o,title){
  const out=[];let inUl=false;const cl=()=>{if(inUl){out.push('</ul>');inUl=false;}};
  blocks.forEach(b=>{
    if(b.t!=='li')cl();
    if(b.t==='page'){if(o.markers&&b.n>1)out.push('<hr>');}
    else if(b.t==='sheet')out.push('<h2>'+esc(b.name)+'</h2>');
    else if(b.t==='h')out.push('<h'+b.l+'>'+esc(b.text)+'</h'+b.l+'>');
    else if(b.t==='p')out.push('<p>'+esc(b.text)+'</p>');
    else if(b.t==='li'){if(!inUl){out.push('<ul>');inUl=true;}out.push('<li>'+esc(b.text)+'</li>');}
    else if(b.t==='table'){const [h,...r]=b.rows;out.push('<table>\n<thead><tr>'+h.map(c=>'<th>'+esc(c)+'</th>').join('')+'</tr></thead>\n<tbody>\n'+r.map(x=>'<tr>'+x.map(c=>'<td>'+esc(c)+'</td>').join('')+'</tr>').join('\n')+'\n</tbody></table>');}
  });cl();
  return wrapHtml(title,out.join('\n'));
}
async function xlsxBlocks(file){
  const X=await lib('xlsx');const wb=await readWB(file,{});const blocks=[];
  for(const n of wb.SheetNames){const a=trimAOA(sheetAOA(X,wb.Sheets[n]));if(!a.length)continue;blocks.push({t:'sheet',name:n});blocks.push({t:'table',rows:a});}
  if(!blocks.length)throw new Error('Workbook is empty');return blocks;
}

/* ===================== DOM (mammoth HTML) -> md / txt ===================== */
function domText(n){return n.textContent.replace(/\s+/g,' ').trim();}
function inl(n,md){
  let s='';
  n.childNodes.forEach(c=>{
    if(c.nodeType===3){s+=c.nodeValue.replace(/\s+/g,' ');return;}
    if(c.nodeType!==1)return;const t=c.tagName.toLowerCase();
    if(t==='br'){s+=md?'  \n':'\n';return;}
    if(t==='img'){s+=md?'[image]':'';return;}
    if(t==='ul'||t==='ol'||t==='table')return;
    const inner=inl(c,md);
    if(!md||!inner.trim()){s+=inner;return;}
    const wrap=(m)=>{const mm=inner.match(/^(\s*)([\s\S]*?)(\s*)$/);s+=mm[1]+m+mm[2]+m+mm[3];};
    if(t==='strong'||t==='b')wrap('**');
    else if(t==='em'||t==='i')wrap('*');
    else if(t==='a'&&c.getAttribute('href'))s+='['+inner.trim()+']('+c.getAttribute('href')+')';
    else if(t==='code')s+='`'+inner+'`';
    else s+=inner;
  });
  return s;
}
function domTable(tbl,md){
  const rows=[...tbl.querySelectorAll('tr')].map(tr=>[...tr.children].map(td=>{
    const parts=[];td.childNodes.forEach(c=>{const t=c.nodeType===1?c.tagName.toLowerCase():'';
      if(t==='ul'||t==='ol')parts.push(domBlocks(c,md,0).replace(/\n+/g,' ; '));else parts.push(c.nodeType===3?c.nodeValue.trim():inl(c,md).trim());});
    return parts.filter(Boolean).join(md?' <br> ':' ').replace(/\s+/g,' ').trim();}));
  if(!rows.length)return '';
  return md?mdTable(rows):rows.map(r=>r.join('\t')).join('\n');
}
function domBlocks(root,md,depth){
  const out=[];
  root.childNodes.forEach(c=>{
    if(c.nodeType===3){const t=c.nodeValue.trim();if(t)out.push(t);return;}
    if(c.nodeType!==1)return;const t=c.tagName.toLowerCase();
    if(/^h[1-6]$/.test(t)){const x=inl(c,false).trim();if(x)out.push(md?'#'.repeat(+t[1])+' '+inl(c,md).trim():x);}
    else if(t==='p'){const x=inl(c,md).trim();if(x)out.push(x);}
    else if(t==='ul'||t==='ol'){
      const items=[];let i=1;
      [...c.children].forEach(li=>{
        const head=inl(li,md).trim();const pre='  '.repeat(depth)+(t==='ol'?(i++)+'. ':'- ');
        let s=pre+head;const sub=[...li.children].filter(x=>/^(ul|ol)$/i.test(x.tagName));
        sub.forEach(u=>{s+='\n'+domBlocks({childNodes:[u]},md,depth+1);});
        items.push(s);
      });
      out.push(items.join('\n'));
    }
    else if(t==='table')out.push(domTable(c,md));
    else if(t==='pre')out.push(md?'```\n'+c.textContent+'\n```':c.textContent);
    else if(t==='blockquote')out.push(domBlocks(c,md,depth).split('\n').map(l=>md?'> '+l:l).join('\n'));
    else if(t==='img'){if(md)out.push('[image]');}
    else if(t==='hr')out.push(md?'---':'');
    else out.push(domBlocks(c,md,depth));
  });
  return out.filter(x=>x!=='').join('\n\n');
}
async function docxHtml(file,o){
  const M=await lib('mammoth');
  const r=await M.convertToHtml({arrayBuffer:await file.arrayBuffer()},{convertImage:M.images.imgElement(async img=>({src:'data:'+img.contentType+';base64,'+await img.read('base64')}))});
  return {html:r.value,messages:r.messages};
}

/* ===================== PDF builders (pdfmake) ===================== */
const PAPER={A4:[595.28,841.89],Letter:[612,792],Legal:[612,1008],A3:[841.89,1190.55]};
function pdfmakeRender(dd){
  return new Promise((res,rej)=>{try{window.pdfMake.createPdf(dd).getBlob(b=>res(b));}catch(e){rej(e);}});
}
function pageFooter(cur,total){return {text:cur+' / '+total,alignment:'center',fontSize:8,color:'#8a90a3',margin:[0,10,0,0]};}
/* --- Word: HTML DOM -> pdfmake --- */
async function prepImages(root){
  const imgs=[...root.querySelectorAll('img')];
  await Promise.all(imgs.map(img=>new Promise(res=>{
    const src=img.getAttribute('src')||'';const im=new Image();
    im.onload=()=>{
      img._w=im.naturalWidth;img._h=im.naturalHeight;
      if(/^data:image\/(png|jpeg|jpg);/i.test(src)){img._src=src;res();return;}
      try{const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;c.getContext('2d').drawImage(im,0,0);img._src=c.toDataURL('image/png');}catch(e){}
      res();
    };
    im.onerror=()=>res();im.src=src;
  })));
}
function wText(n){return (n.textContent||'').replace(/\s+/g,' ').trim();}
function runs(n,st,acc,flush,ctx){
  n.childNodes.forEach(c=>{
    if(c.nodeType===3){const t=c.nodeValue.replace(/\s+/g,' ');if(t)acc.push(Object.assign({text:t},st));return;}
    if(c.nodeType!==1)return;const t=c.tagName.toLowerCase();
    if(t==='br'){acc.push({text:'\n'});return;}
    if(t==='img'){flush();if(c._src){const mw=ctx.avail;let w=c._w,h=c._h;const k=Math.min(1,mw/w,620/h);ctx.cur.push({image:c._src,width:Math.max(8,w*k),margin:[0,2,0,6]});}return;}
    if(t==='ul'||t==='ol'||t==='table')return;
    const s2=Object.assign({},st);
    if(t==='strong'||t==='b')s2.bold=true;if(t==='em'||t==='i')s2.italics=true;if(t==='u')s2.decoration='underline';
    if(t==='a'&&c.getAttribute('href')){s2.link=c.getAttribute('href');s2.color='#1a55c8';s2.decoration='underline';}
    if(t==='sup'||t==='sub')s2.fontSize=(st.fontSize||ctx.base)*0.75;
    runs(c,s2,acc,flush,ctx);
  });
}
function wBlocks(root,ctx,st){
  const saveCur=ctx.cur;const out=[];ctx.cur=out;
  const trimRuns=a=>{while(a.length&&a[0].text===' ')a.shift();while(a.length&&a[a.length-1].text===' ')a.pop();if(a.length){a[0].text=a[0].text.replace(/^\s+/,'');a[a.length-1].text=a[a.length-1].text.replace(/\s+$/,'');}return a;};
  const para=(node,extra)=>{
    let acc=[];
    const flush=()=>{trimRuns(acc);if(acc.length&&acc.some(r=>r.text.trim()!==''))ctx.cur.push(Object.assign({text:acc,margin:[0,0,0,6],lineHeight:1.2},extra||{}));acc=[];};
    runs(node,st||{},acc,flush,ctx);flush();
  };
  root.childNodes.forEach(c=>{
    if(c.nodeType===3){const t=c.nodeValue.trim();if(t)out.push({text:t,margin:[0,0,0,6]});return;}
    if(c.nodeType!==1)return;const t=c.tagName.toLowerCase();
    if(/^h[1-6]$/.test(t)){const lv=+t[1];const fs=[0,22,18,15,13,11.5,10.5][lv];para(c,{fontSize:fs,bold:true,margin:[0,lv<3?10:6,0,6],color:'#14213d'});}
    else if(t==='p'||t==='pre'||t==='blockquote'||t==='figure'){
      if(c.querySelector('p,ul,ol,table')&&t!=='p')out.push(...wBlocks(c,ctx,st));
      else para(c,t==='pre'?{font:'Roboto',fontSize:9}:t==='blockquote'?{italics:true,margin:[14,0,0,6]}:null);
    }
    else if(t==='ul'||t==='ol'){
      const items=[...c.children].filter(x=>x.tagName.toLowerCase()==='li').map(li=>{
        const sub=wBlocks(li,ctx,st);
        // mammoth puts text directly in <li>; wBlocks handles loose text nodes + nested lists
        return sub.length===1?sub[0]:{stack:sub};
      });
      if(items.length)out.push({[t]:items,margin:[0,0,0,6]});
    }
    else if(t==='table')out.push(wTable(c,ctx));
    else if(t==='img'){const a=[];runs({childNodes:[c]},{},a,()=>{},ctx);}
    else if(t==='hr')out.push({canvas:[{type:'line',x1:0,y1:2,x2:ctx.avail,y2:2,lineWidth:.7,lineColor:'#b8bdcc'}],margin:[0,6,0,8]});
    else if(t==='li'){para(c);}
    else{ // div/span/section: recurse, loose inline text becomes paragraphs
      if(c.querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,table'))out.push(...wBlocks(c,ctx,st));else para(c);
    }
  });
  ctx.cur=saveCur;return out;
}
function wTable(tbl,ctx){
  const trs=[...tbl.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')];
  const grid=[];let nC=0;
  trs.forEach((tr,r)=>{
    grid[r]=grid[r]||[];let c=0;
    [...tr.children].forEach(td=>{
      while(grid[r][c])c++;
      const cs=Math.max(1,td.colSpan||1),rs=Math.max(1,td.rowSpan||1);
      const isH=td.tagName.toLowerCase()==='th';
      const inner=wBlocks(td,Object.assign({},ctx,{avail:Math.max(60,ctx.avail/Math.max(1,tr.children.length)-8)}),isH?{bold:true}:{});
      const cell=inner.length?{stack:inner}:{text:''};
      cell.colSpan=cs;cell.rowSpan=rs;cell._len=wText(td).length;if(isH)cell.fillColor='#eef1f8';
      grid[r][c]=cell;
      for(let i=0;i<rs;i++)for(let j=0;j<cs;j++){if(i||j){grid[r+i]=grid[r+i]||[];grid[r+i][c+j]={};}}
      c+=cs;
    });
    nC=Math.max(nC,grid[r].length);
  });
  if(!grid.length||!nC)return {text:''};
  const w=new Array(nC).fill(4);
  grid.forEach(row=>{for(let c=0;c<nC;c++){const x=row[c];if(x&&x._len!==undefined&&(x.colSpan||1)===1)w[c]=Math.max(w[c],Math.min(60,x._len));}});
  const tot=w.reduce((a,b)=>a+b,0);
  const widths=w.map(x=>Math.max(28,Math.floor(ctx.avail*x/tot)-1));
  const body=grid.map(row=>{const r=[];for(let c=0;c<nC;c++){const x=row[c]||{text:''};delete x._len;r.push(x);}return r;});
  return {table:{headerRows:0,widths,body},layout:{hLineWidth:()=>.5,vLineWidth:()=>.5,hLineColor:()=>'#9aa1b8',vLineColor:()=>'#9aa1b8',paddingLeft:()=>4,paddingRight:()=>4,paddingTop:()=>3,paddingBottom:()=>3},margin:[0,2,0,10]};
}
async function wordToPdf(file,o){
  await lib('pdfmake');
  const {html}=await docxHtml(file);
  const doc=new DOMParser().parseFromString('<body>'+html+'</body>','text/html');
  await prepImages(doc.body);
  const ps=PAPER[o.paper]||PAPER.A4;const m=o.margin==='narrow'?36:o.margin==='wide'?72:54;
  const ctx={avail:ps[0]-2*m,base:+o.fontSize||10.5,cur:null};
  const content=wBlocks(doc.body,ctx,{});
  if(!content.length)content.push({text:'(empty document)',italics:true,color:'#888'});
  return pdfmakeRender({pageSize:o.paper||'A4',pageMargins:[m,m,m,m+8],content,defaultStyle:{fontSize:ctx.base,lineHeight:1.2},footer:o.pageNumbers?pageFooter:undefined,info:{title:base(file.name)}});
}
/* --- Excel: sheets -> pdfmake tables --- */
function sheetPdfContent(X,ws,name,o,first){
  const ref=ws['!ref'];if(!ref)return null;
  const range=X.utils.decode_range(ref);
  let a=sheetAOA(X,ws);const r0=range.s.r,c0=range.s.c;
  // trim trailing blanks but keep geometry for merges
  const rowsN=trimAOA(a.map(r=>r.slice())).length;if(!rowsN)return null;
  a=a.slice(0,rowsN);let nC=0;a.forEach(r=>{for(let i=r.length-1;i>=0;i--){if(r[i]!==''){nC=Math.max(nC,i+1);break;}}});
  (ws['!merges']||[]).forEach(m=>{nC=Math.max(nC,m.e.c-c0+1);});
  a=a.map(r=>{const x=r.slice(0,nC);while(x.length<nC)x.push('');return x;});
  const ps=PAPER[o.paper]||PAPER.A4;
  const land=o.orient==='landscape'||(o.orient==='auto'&&nC>6);
  const pw=land?ps[1]:ps[0];const mg=28;const avail=pw-2*mg;
  const CH=24; // columns per band
  const bands=[];for(let s=0;s<nC;s+=CH)bands.push([s,Math.min(nC,s+CH)]);
  const merges=bands.length===1?(ws['!merges']||[]).map(m=>({sr:m.s.r-r0,sc:m.s.c-c0,er:m.e.r-r0,ec:m.e.c-c0})).filter(m=>m.sr>=0&&m.sc>=0):[];
  const mergeAt={},covered={};
  merges.forEach(m=>{mergeAt[m.sr+','+m.sc]=m;for(let r=m.sr;r<=m.er;r++)for(let c=m.sc;c<=m.ec;c++)if(r!==m.sr||c!==m.sc)covered[r+','+c]=1;});
  const out=[];
  const hdrOn=o.header;
  const title=o.sheetTitle?{text:name,fontSize:13,bold:true,margin:[0,0,0,6],color:'#14213d'}:null;
  bands.forEach((bd,bi)=>{
    const cols=[];if(bi>0&&bd[0]>0)cols.push(0);for(let c=bd[0];c<bd[1];c++)cols.push(c);
    const wts=cols.map(c=>{let m=3;a.forEach(r=>{m=Math.max(m,Math.min(36,String(r[c]).length));});return m;});
    const tot=wts.reduce((x,y)=>x+y,0);
    const fs=Math.max(5.5,Math.min(9.5,(avail/tot)/0.52));
    const widths=wts.map(w=>Math.max(14,Math.floor(avail*w/tot)-1));
    const body=[];
    a.forEach((row,ri)=>{
      const line=[];
      cols.forEach(c=>{
        if(covered[ri+','+c]){line.push({});return;}
        const v=String(row[c]);const isH=hdrOn&&ri===0;
        const cell={text:v,fontSize:fs,bold:isH,fillColor:isH?'#e6ebf5':undefined,alignment:(!isH&&!/^0\d/.test(v)&&/^[-+($€£]?\s?[\d.,]+\s?%?\)?$/.test(v))?'right':'left'};
        const m=mergeAt[ri+','+c];if(m&&bands.length===1){cell.colSpan=m.ec-m.sc+1;cell.rowSpan=m.er-m.sr+1;}
        line.push(cell);
      });
      body.push(line);
    });
    const grid=o.grid;
    const block={table:{headerRows:hdrOn?1:0,widths,body},layout:{hLineWidth:()=>grid?.4:0,vLineWidth:()=>grid?.4:0,hLineColor:()=>'#b5bccd',vLineColor:()=>'#b5bccd',paddingLeft:()=>3,paddingRight:()=>3,paddingTop:()=>2,paddingBottom:()=>2,fillColor:(ri)=>(o.zebra&&ri>(hdrOn?0:-1)&&ri%2===0)?'#f6f8fc':null}};
    if(bi===0&&title)out.push(title);
    if(bands.length>1)out.push({text:'Columns '+(bd[0]+1)+'–'+bd[1],fontSize:8,color:'#8a90a3',margin:[0,bi?10:0,0,3],pageBreak:bi?'before':undefined});
    out.push(block);
  });
  return {content:out,land,first};
}
async function excelToPdf(file,o){
  const X=await lib('xlsx');await lib('pdfmake');
  const wb=await readWB(file,{detect:false});
  const ps=PAPER[o.paper]||PAPER.A4;
  // each sheet in its own section; orientation can change per sheet => pdfmake: use pageOrientation on a pageBreak marker
  const content=[];let firstLand=null;let n=0;
  for(const name of wb.SheetNames){
    const r=sheetPdfContent(X,wb.Sheets[name],name,Object.assign({},o,{sheetTitle:o.sheetTitle||wb.SheetNames.length>1}),n===0);
    if(!r)continue;
    if(n===0){firstLand=r.land;content.push(...r.content);}
    else{const head={text:'',pageBreak:'before',pageOrientation:r.land?'landscape':'portrait'};content.push(head,...r.content);}
    n++;await tick();
  }
  if(!n)throw new Error('The workbook has no data');
  return pdfmakeRender({pageSize:o.paper||'A4',pageOrientation:firstLand?'landscape':'portrait',pageMargins:[28,28,28,34],content,defaultStyle:{fontSize:8.5},footer:o.pageNumbers?pageFooter:undefined,info:{title:base(file.name)}});
}

/* ===================== PDF tools (pdf-lib / pdf.js) ===================== */
async function plDoc(file){
  const L=await lib('pdflib');
  try{return await L.PDFDocument.load(await file.arrayBuffer(),{ignoreEncryption:true,updateMetadata:false});}
  catch(e){throw new Error('Cannot read PDF ('+(e.message||e)+')');}
}
async function bitmapOf(file){
  try{return await createImageBitmap(file,{imageOrientation:'from-image'});}
  catch(e){throw new Error('Cannot decode image "'+file.name+'" (HEIC/RAW? use the Image Converter first)');}
}
async function imgPdfPage(pdf,L,file,o){
  const bm=await bitmapOf(file);const c=document.createElement('canvas');c.width=bm.width;c.height=bm.height;
  const cx=c.getContext('2d');const isPng=ext(file.name)==='png'||ext(file.name)==='webp'||ext(file.name)==='gif'||ext(file.name)==='avif';
  if(!isPng){cx.fillStyle='#fff';cx.fillRect(0,0,c.width,c.height);}
  cx.drawImage(bm,0,0);
  const bytes=new Uint8Array(await (await canvasBlob(c,isPng?'image/png':'image/jpeg',0.93)).arrayBuffer());
  const img=isPng?await pdf.embedPng(bytes):await pdf.embedJpg(bytes);
  let pw,ph;const mm=(+o.margin||0)*2.8346;
  if(o.paper==='fit'){pw=img.width+2*mm;ph=img.height+2*mm;}
  else{[pw,ph]=PAPER[o.paper]||PAPER.A4;if(o.orient==='landscape'||(o.orient==='auto'&&img.width>img.height))[pw,ph]=[ph,pw];}
  const page=pdf.addPage([pw,ph]);
  const k=Math.min((pw-2*mm)/img.width,(ph-2*mm)/img.height);const w=img.width*k,h=img.height*k;
  page.drawImage(img,{x:(pw-w)/2,y:(ph-h)/2,width:w,height:h});
}
/* ===================== operations registry ===================== */
const OPS={};
const TABS=[{id:'convert',label:'Convert'},{id:'pdf',label:'PDF tools'},{id:'extract',label:'Extract'}];
const PAPER_OPT=[['A4','A4'],['Letter','US Letter'],['Legal','US Legal'],['A3','A3']];
function op(id,def){def.id=id;OPS[id]=def;}
const outFile=(name,blob)=>({name:safeName(name),blob});

op('word2pdf',{tab:'convert',label:'Word → PDF',accept:['docx'],mode:'each',
  desc:'Converts <b>.docx</b> to a text-based PDF. All text, lists, tables and images are kept; fonts and exact page layout are re-flowed. Old <b>.doc</b> files must be saved as .docx first.',
  opts:[{k:'paper',label:'Paper size',t:'select',o:PAPER_OPT,def:'A4'},{k:'margin',label:'Margins',t:'seg',o:[['narrow','Narrow'],['normal','Normal'],['wide','Wide']],def:'normal'},{k:'fontSize',label:'Base font size',t:'select',o:[['9','9 pt'],['10','10 pt'],['10.5','10.5 pt'],['11','11 pt'],['12','12 pt']],def:'10.5'},{k:'pageNumbers',label:'Page numbers',t:'check',def:true}],
  async run(f,o){const b=await wordToPdf(f,o);return [outFile(base(f.name)+'.pdf',b)];}});
op('excel2pdf',{tab:'convert',label:'Excel → PDF',accept:EXCEL,mode:'each',
  desc:'Prints every sheet as a table (merged cells supported). Sheets wider than 24 columns are split into bands that repeat the first column, so no data is cut off.',
  opts:[{k:'paper',label:'Paper size',t:'select',o:PAPER_OPT,def:'A4'},{k:'orient',label:'Orientation',t:'seg',o:[['auto','Auto'],['portrait','Portrait'],['landscape','Landscape']],def:'auto'},{k:'header',label:'First row is a header',t:'check',def:true},{k:'grid',label:'Show gridlines',t:'check',def:true},{k:'zebra',label:'Alternate row shading',t:'check',def:false},{k:'sheetTitle',label:'Always print sheet name',t:'check',def:false},{k:'pageNumbers',label:'Page numbers',t:'check',def:true}],
  async run(f,o){return [outFile(base(f.name)+'.pdf',await excelToPdf(f,o))];}});
op('x2csv',{tab:'convert',label:'Excel → CSV',accept:['xlsx','xls','xlsm','ods'],mode:'each',
  desc:'Exports each sheet as a CSV file using the values as displayed in Excel. Several sheets produce one CSV per sheet.',
  opts:[{k:'sheets',label:'Sheets',t:'seg',o:[['all','All sheets'],['first','First only']],def:'all'},{k:'delim',label:'Delimiter',t:'select',o:[[',','Comma ( , )'],[';','Semicolon ( ; )'],['\t','Tab'],['|','Pipe ( | )']],def:','},{k:'bom',label:'UTF-8 BOM (keeps accents in Excel)',t:'check',def:true}],
  async run(f,o){const X=await lib('xlsx');const wb=await readWB(f);const names=o.sheets==='first'?wb.SheetNames.slice(0,1):wb.SheetNames;const out=[];
    names.forEach(n=>{const csv=X.utils.sheet_to_csv(wb.Sheets[n],{FS:o.delim,blankrows:false});out.push(outFile(base(f.name)+(names.length>1?'_'+n:'')+'.csv',textBlob((o.bom?'\ufeff':'')+csv,'text/csv')));});
    return out;}});
op('x2json',{tab:'convert',label:'Excel → JSON',accept:EXCEL,mode:'each',
  desc:'Converts sheets to JSON. With <b>headers</b> the first row becomes the keys. A workbook with several sheets becomes an object <code>{"Sheet": [...]}</code>.',
  opts:[{k:'shape',label:'Rows as',t:'seg',o:[['obj','Objects (headers)'],['arr','Arrays']],def:'obj'},{k:'vals',label:'Values',t:'seg',o:[['raw','Raw'],['fmt','As displayed']],def:'raw'},{k:'pretty',label:'Pretty print',t:'check',def:true}],
  async run(f,o){const X=await lib('xlsx');const wb=await readWB(f);const res={};
    wb.SheetNames.forEach(n=>{res[n]=X.utils.sheet_to_json(wb.Sheets[n],{header:o.shape==='arr'?1:undefined,raw:o.vals==='raw',defval:o.shape==='arr'?'':null,blankrows:false});});
    const data=wb.SheetNames.length===1?res[wb.SheetNames[0]]:res;
    return [outFile(base(f.name)+'.json',textBlob(JSON.stringify(data,null,o.pretty?2:0),'application/json'))];}});
op('x2xlsx',{tab:'convert',label:'CSV / JSON → Excel',accept:['csv','tsv','txt','json','xls','ods','xlsm','xlsx'],mode:'each',
  desc:'Builds an <b>.xlsx</b> from CSV, TSV or JSON (array of objects, array of arrays, or <code>{"Sheet": [...]}</code>). Also converts .xls / .ods to .xlsx. Numbers keep leading zeros (e.g. SKU 00123 stays text).',
  opts:[{k:'delim',label:'CSV delimiter',t:'select',o:[['auto','Auto-detect'],[',','Comma'],[';','Semicolon'],['\t','Tab'],['|','Pipe']],def:'auto'},{k:'detect',label:'Detect numbers in CSV',t:'check',def:true},{k:'autow',label:'Auto-fit column widths',t:'check',def:true}],
  async run(f,o){const X=await lib('xlsx');let wb;
    if(ext(f.name)==='json'){
      let d;try{d=JSON.parse((await f.text()).replace(/^\ufeff/,''));}catch(e){throw new Error('Invalid JSON: '+e.message);}
      const flat=v=>(v&&typeof v==='object')?JSON.stringify(v):v;
      const mk=a=>{if(!Array.isArray(a))a=[a];if(a.length&&Array.isArray(a[0]))return X.utils.aoa_to_sheet(a.map(r=>r.map(flat)));return X.utils.json_to_sheet(a.map(r=>(r&&typeof r==='object'&&!Array.isArray(r))?Object.fromEntries(Object.entries(r).map(([k,v])=>[k,flat(v)])):{value:r}));};
      wb=X.utils.book_new();
      if(d&&!Array.isArray(d)&&typeof d==='object'&&Object.values(d).length&&Object.values(d).every(Array.isArray)){Object.keys(d).forEach(k=>X.utils.book_append_sheet(wb,mk(d[k]),k.slice(0,31)||'Sheet'));}
      else X.utils.book_append_sheet(wb,mk(d),'Sheet1');
    }else wb=await readWB(f,o);
    if(o.autow)wb.SheetNames.forEach(n=>{const a=sheetAOA(X,wb.Sheets[n]);const w=[];a.forEach(r=>r.forEach((v,i)=>{w[i]=Math.max(w[i]||6,Math.min(60,String(v).length+2));}));wb.Sheets[n]['!cols']=w.map(x=>({wch:x}));});
    const buf=X.write(wb,{bookType:'xlsx',type:'array',cellDates:true});
    return [outFile(base(f.name)+'.xlsx',new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))];}});
op('pdf2xlsx',{tab:'convert',label:'PDF tables → Excel',accept:['pdf'],mode:'each',
  desc:'Detects tables in a text-based PDF and writes each one to its own sheet. Text outside tables is collected on a “Text” sheet so nothing is lost. Works best on digital (not scanned) PDFs.',
  opts:[{k:'text',label:'Add a “Text” sheet with the rest of the content',t:'check',def:true}],
  async run(f,o,ctx){const X=await lib('xlsx');const {blocks}=await pdfStructure(f,ctx.progress);const wb=X.utils.book_new();let page=0,t=0;const txt=[];
    blocks.forEach(b=>{if(b.t==='page')page=b.n;else if(b.t==='table'){t++;const ws=X.utils.aoa_to_sheet(b.rows);ws['!cols']=b.rows[0].map((_,i)=>({wch:Math.min(50,Math.max(8,...b.rows.map(r=>String(r[i]||'').length+2)))}));X.utils.book_append_sheet(wb,ws,('P'+page+'-T'+t).slice(0,31));}else if(b.t==='h'||b.t==='p'||b.t==='li')txt.push([page,b.text]);});
    if(!t&&!txt.length)throw new Error('Nothing to export');
    if(!t)o.text=true;
    if(o.text&&txt.length)X.utils.book_append_sheet(wb,X.utils.aoa_to_sheet([['Page','Text'],...txt]),'Text');
    if(!t)ctx.note='No table detected — exported text only';else ctx.note=t+' table'+(t>1?'s':'');
    return [outFile(base(f.name)+'.xlsx',new Blob([X.write(wb,{bookType:'xlsx',type:'array'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))];}});

op('merge',{tab:'pdf',label:'Merge PDFs',accept:['pdf',...IMGS],mode:'all',min:2,
  desc:'Combines files into one PDF in the order shown in the list (use ▲ ▼ to reorder). Images are added as pages.',
  opts:[{k:'name',label:'Output name',t:'text',def:'merged'}],
  async run(files,o){const L=await lib('pdflib');const out=await L.PDFDocument.create();
    for(const f of files){if(ext(f.name)==='pdf'){const d=await plDoc(f);const pg=await out.copyPages(d,d.getPageIndices());pg.forEach(p=>out.addPage(p));}else await imgPdfPage(out,L,f,{paper:'fit',margin:0});}
    return [outFile((o.name||'merged').replace(/\.pdf$/i,'')+'.pdf',new Blob([await out.save()],{type:'application/pdf'}))];}});
op('split',{tab:'pdf',label:'Split PDF',accept:['pdf'],mode:'each',
  desc:'Splits a PDF into several files, or extracts selected pages into one file. Page numbers start at 1; use <code>last</code> for the final page.',
  opts:[{k:'how',label:'Split mode',t:'select',o:[['each','Every page → own file'],['every','Every N pages'],['ranges','Custom ranges (one file per range)'],['extract','Extract pages into one file']],def:'each'},{k:'n',label:'Pages per file',t:'number',def:5,min:1,show:o=>o.how==='every'},{k:'ranges',label:'Page ranges',t:'text',def:'1-3, 5, 7-last',show:o=>o.how==='ranges'||o.how==='extract',hint:'Example: 1-3, 5, 8-last'}],
  async run(f,o){const L=await lib('pdflib');const src=await plDoc(f);const n=src.getPageCount();let groups;
    if(o.how==='each')groups=Array.from({length:n},(_,i)=>[i]);
    else if(o.how==='every'){const k=Math.max(1,parseInt(o.n,10)||1);groups=[];for(let i=0;i<n;i+=k)groups.push(Array.from({length:Math.min(k,n-i)},(_,j)=>i+j));}
    else if(o.how==='ranges')groups=parseRanges(o.ranges,n);
    else groups=[parseRanges(o.ranges,n).flat()];
    const out=[];const pad=String(n).length;
    for(const g of groups){const d=await L.PDFDocument.create();(await d.copyPages(src,g)).forEach(p=>d.addPage(p));
      const label=o.how==='extract'?'extract':(g.length===1?'p'+String(g[0]+1).padStart(pad,'0'):'p'+(g[0]+1)+'-'+(g[g.length-1]+1));
      out.push(outFile(base(f.name)+'_'+label+'.pdf',new Blob([await d.save()],{type:'application/pdf'})));}
    return out;}});
op('rotate',{tab:'pdf',label:'Rotate pages',accept:['pdf'],mode:'each',
  desc:'Rotates all pages, or only the pages you list, clockwise.',
  opts:[{k:'angle',label:'Rotate clockwise',t:'seg',o:[['90','90°'],['180','180°'],['270','270°']],def:'90'},{k:'pages',label:'Pages',t:'text',def:'all',hint:'“all” or e.g. 1-3, 5'}],
  async run(f,o){const L=await lib('pdflib');const d=await plDoc(f);const idx=parseRanges(o.pages,d.getPageCount()).flat();
    idx.forEach(i=>{const p=d.getPage(i);p.setRotation(L.degrees((p.getRotation().angle+(+o.angle))%360));});
    return [outFile(base(f.name)+'_rotated.pdf',new Blob([await d.save()],{type:'application/pdf'}))];}});
op('delete',{tab:'pdf',label:'Delete pages',accept:['pdf'],mode:'each',
  desc:'Removes the listed pages and keeps the rest.',
  opts:[{k:'pages',label:'Pages to delete',t:'text',def:'',hint:'Example: 2, 5-7, last'}],
  async run(f,o){if(!(o.pages||'').trim())throw new Error('Enter the pages to delete');const d=await plDoc(f);const n=d.getPageCount();
    const del=new Set(parseRanges(o.pages,n).flat());if(del.size>=n)throw new Error('Cannot delete every page');
    [...del].sort((a,b)=>b-a).forEach(i=>d.removePage(i));
    return [outFile(base(f.name)+'_edited.pdf',new Blob([await d.save()],{type:'application/pdf'}))];}});
op('pdf2img',{tab:'pdf',label:'PDF → Images',accept:['pdf'],mode:'each',
  desc:'Renders PDF pages as JPG or PNG images (one file per page).',
  opts:[{k:'fmt',label:'Format',t:'seg',o:[['jpg','JPG'],['png','PNG']],def:'jpg'},{k:'dpi',label:'Resolution',t:'select',o:[['72','72 DPI (screen)'],['110','110 DPI'],['150','150 DPI (good)'],['200','200 DPI'],['300','300 DPI (print)']],def:'150'},{k:'q',label:'JPG quality',t:'range',min:50,max:100,def:90,show:o=>o.fmt==='jpg'},{k:'pages',label:'Pages',t:'text',def:'all',hint:'“all” or e.g. 1-3, 5'}],
  async run(f,o,ctx){const doc=await pdfOpen(f);const idx=parseRanges(o.pages,doc.numPages).flat();const out=[];const pad=String(doc.numPages).length;
    for(let k=0;k<idx.length;k++){const page=await doc.getPage(idx[k]+1);let sc=(+o.dpi)/72;let vp=page.getViewport({scale:sc});
      const mx=Math.max(vp.width,vp.height);if(mx>9000){sc*=9000/mx;vp=page.getViewport({scale:sc});}
      const c=document.createElement('canvas');c.width=Math.ceil(vp.width);c.height=Math.ceil(vp.height);const cx=c.getContext('2d');
      if(o.fmt==='jpg'){cx.fillStyle='#fff';cx.fillRect(0,0,c.width,c.height);}
      await page.render({canvasContext:cx,viewport:vp}).promise;
      const b=await canvasBlob(c,o.fmt==='jpg'?'image/jpeg':'image/png',(+o.q||90)/100);
      out.push(outFile(base(f.name)+'_p'+String(idx[k]+1).padStart(pad,'0')+'.'+o.fmt,b));c.width=c.height=0;
      ctx.progress((k+1)/idx.length);await tick();}
    return out;}});
op('img2pdf',{tab:'pdf',label:'Images → PDF',accept:IMGS,mode:'all',min:1,
  desc:'Turns images into PDF pages in the order shown (use ▲ ▼ to reorder). HEIC/RAW are not supported here — convert them with “Đổi ảnh” first.',
  opts:[{k:'each',label:'Output',t:'seg',o:[['one','One PDF'],['many','One PDF per image']],def:'one'},{k:'paper',label:'Page size',t:'select',o:[['fit','Fit to image'],...PAPER_OPT],def:'A4'},{k:'orient',label:'Orientation',t:'seg',o:[['auto','Auto'],['portrait','Portrait'],['landscape','Landscape']],def:'auto',show:o=>o.paper!=='fit'},{k:'margin',label:'Margin (mm)',t:'select',o:[['0','None'],['5','5 mm'],['10','10 mm'],['20','20 mm']],def:'10'},{k:'name',label:'Output name',t:'text',def:'images',show:o=>o.each==='one'}],
  async run(files,o){const L=await lib('pdflib');const out=[];
    if(o.each==='one'){const d=await L.PDFDocument.create();for(const f of files)await imgPdfPage(d,L,f,o);out.push(outFile((o.name||'images').replace(/\.pdf$/i,'')+'.pdf',new Blob([await d.save()],{type:'application/pdf'})));}
    else for(const f of files){const d=await L.PDFDocument.create();await imgPdfPage(d,L,f,o);out.push(outFile(base(f.name)+'.pdf',new Blob([await d.save()],{type:'application/pdf'})));}
    return out;}});

const EXTRACT_ACCEPT=['pdf','docx',...EXCEL];
const MARK={k:'markers',label:'Page / sheet separators',t:'check',def:true};
async function extractAs(f,o,ctx,kind){
  const e=ext(f.name);const title=base(f.name);
  if(e==='docx'){
    const {html}=await docxHtml(f);
    if(kind==='html')return wrapHtml(title,html);
    const doc=new DOMParser().parseFromString('<body>'+html+'</body>','text/html');
    return domBlocks(doc.body,kind==='md',0)+'\n';
  }
  let blocks;
  if(e==='pdf')blocks=(await pdfStructure(f,ctx.progress)).blocks;else blocks=await xlsxBlocks(f);
  if(kind==='txt')return blocksToTxt(blocks,o);
  if(kind==='md')return blocksToMd(blocks,o,'');
  return blocksToHtml(blocks,o,title);
}
op('ex-txt',{tab:'extract',label:'Extract → Text (.txt)',accept:EXTRACT_ACCEPT,mode:'each',
  desc:'Pulls all text out of <b>PDF, Word or Excel</b> files. Tables become tab-separated rows, so they paste straight into Excel.',opts:[MARK],
  async run(f,o,ctx){return [outFile(base(f.name)+'.txt',textBlob(await extractAs(f,o,ctx,'txt')))];}});
op('ex-md',{tab:'extract',label:'Extract → Markdown (.md)',accept:EXTRACT_ACCEPT,mode:'each',
  desc:'Exports headings, lists, bold/italic, links and <b>tables</b> as Markdown. PDF structure is detected from text size and column positions.',opts:[MARK],
  async run(f,o,ctx){return [outFile(base(f.name)+'.md',textBlob(await extractAs(f,o,ctx,'md'),'text/markdown'))];}});
op('ex-html',{tab:'extract',label:'Extract → HTML (.html)',accept:EXTRACT_ACCEPT,mode:'each',
  desc:'Creates a clean standalone HTML page. Word images are embedded; tables are kept as real HTML tables.',opts:[MARK],
  async run(f,o,ctx){return [outFile(base(f.name)+'.html',textBlob(await extractAs(f,o,ctx,'html'),'text/html'))];}});

const PRESETS=[
  {op:'word2pdf',t:'Word → PDF',s:'.docx to PDF'},
  {op:'excel2pdf',t:'Excel → PDF',s:'Every sheet as a table'},
  {op:'x2csv',t:'Excel → CSV',s:'One CSV per sheet'},
  {op:'x2xlsx',t:'CSV → Excel',s:'CSV / JSON to .xlsx'},
  {op:'pdf2xlsx',t:'PDF → Excel',s:'Tables to sheets'},
  {op:'merge',t:'Merge PDFs',s:'Combine into one'},
  {op:'pdf2img',t:'PDF → JPG',s:'One image per page'}
];

/* ===================== UI state ===================== */
const S={tab:'convert',op:'word2pdf',files:[],results:[],opts:{},busy:false,id:0};
function curOp(){return OPS[S.op];}
function optsFor(id){
  if(!S.opts[id]){const o={};OPS[id].opts.forEach(d=>{o[d.k]=d.def;});S.opts[id]=o;}
  return S.opts[id];
}
function compat(f){return curOp().accept.indexOf(f.ext)>=0;}
function addFiles(list){
  let n=0;
  [...list].forEach(file=>{
    if(file.size===0)return;
    if(S.files.some(x=>x.file.name===file.name&&x.file.size===file.size&&x.file.lastModified===file.lastModified))return;
    S.files.push({id:++S.id,file,ext:ext(file.name),st:'ready',msg:''});n++;
  });
  if(n){S.results=[];S.files.forEach(f=>{if(f.st!=='run'){f.st='ready';f.msg='';}});}
  // auto-switch to a sensible op if nothing added is compatible
  if(n&&!S.files.some(compat)){const hit=Object.values(OPS).find(o=>S.files.every(f=>o.accept.indexOf(f.ext)>=0))||Object.values(OPS).find(o=>S.files.some(f=>o.accept.indexOf(f.ext)>=0));if(hit){setOp(hit.id);toast('Switched to “'+hit.label+'” to match your files');return;}}
  render();
}
function setOp(id){S.op=id;S.tab=OPS[id].tab;S.results=[];S.files.forEach(f=>{f.st='ready';f.msg='';});render();}
function setTab(t){S.tab=t;const cur=curOp();if(cur.tab!==t){const first=Object.values(OPS).find(o=>o.tab===t);S.op=first.id;S.results=[];}render();}

function render(){
  const o=curOp();
  document.body.classList.toggle('has',S.files.length>0||S.results.length>0);
  $('#tabs').innerHTML=TABS.map(t=>'<button role="tab" data-tab="'+t.id+'" aria-selected="'+(S.tab===t.id)+'">'+t.label+'</button>').join('');
  $('#pgrid').innerHTML=PRESETS.map(p=>'<button class="pc'+(S.op===p.op?' on':'')+'" data-preset="'+p.op+'"><b>'+esc(p.t)+'</b><span>'+esc(p.s)+'</span></button>').join('');
  const ok=S.files.filter(compat);
  const need=o.min||1;
  $('#run').disabled=S.busy||ok.length<need;
  $('#run').textContent=S.busy?'Working…':'▶ Convert'+(ok.length?' ('+ok.length+')':'');
  $('#clear').disabled=S.busy||(!S.files.length&&!S.results.length);
  $('#dlall').hidden=S.results.length<2;
  $('#file-in').accept=o.accept.map(e=>'.'+e).join(',');
  const tot=S.files.reduce((a,f)=>a+f.file.size,0);
  $('#stats').innerHTML='<span><b>'+S.files.length+'</b> file'+(S.files.length===1?'':'s')+' · '+fmtSize(tot)+'</span>'+(ok.length<S.files.length?'<span style="color:var(--warn)">'+(S.files.length-ok.length)+' not supported by “'+esc(o.label)+'” (will be skipped)</span>':'')+(need>1&&ok.length<need?'<span style="color:var(--warn)">Add at least '+need+' files</span>':'');
  $('#empty p.acc').textContent='Accepts: '+o.accept.map(e=>'.'+e).join('  ');
  // queue
  $('#qh').classList.toggle('on',S.files.length>0);
  $('#list').innerHTML=S.files.map((f,i)=>{
    const ft=FTYPE[f.ext]||[(f.ext||'?').slice(0,4).toUpperCase(),'#6c7592'];const c=compat(f);
    const st=f.st==='ready'?(c?['Ready','']:['Not supported here','warn']):f.st==='run'?['Working…','run']:f.st==='done'?['✓ '+(f.msg||'Done'),'ok']:['✕ '+f.msg,'bad'];
    return '<li data-id="'+f.id+'"><div class="ft" style="background:'+ft[1]+'">'+esc(ft[0])+'</div><div class="nm"><b title="'+esc(f.file.name)+'">'+esc(f.file.name)+'</b><span>'+esc(f.ext.toUpperCase()||'FILE')+'</span></div><div class="sz">'+fmtSize(f.file.size)+'</div><div class="st '+st[1]+'" title="'+esc(st[0])+'">'+esc(st[0])+'</div><div class="ac"><button class="ib" data-a="up" title="Move up"'+(i===0||S.busy?' disabled':'')+'>▲</button><button class="ib" data-a="dn" title="Move down"'+(i===S.files.length-1||S.busy?' disabled':'')+'>▼</button><button class="ib" data-a="rm" title="Remove"'+(S.busy?' disabled':'')+'>✕</button></div></li>';
  }).join('');
  $('#oh').classList.toggle('on',S.results.length>0);
  $('#ohc').textContent=S.results.length+' file'+(S.results.length===1?'':'s');
  $('#outs').innerHTML=S.results.map((r,i)=>{
    const e=ext(r.name);const ft=FTYPE[e]||[e.toUpperCase().slice(0,4),'#6c7592'];
    return '<li><div class="ft" style="background:'+ft[1]+'">'+esc(ft[0])+'</div><div class="nm"><b title="'+esc(r.name)+'">'+esc(r.name)+'</b><span>Output</span></div><div class="sz">'+fmtSize(r.blob.size)+'</div><div class="st ok">Ready</div><div class="ac"><button class="b s p" data-dl="'+i+'">Download</button></div></li>';
  }).join('');
  renderPanel();
}
function renderPanel(){
  const o=curOp();const v=optsFor(o.id);
  const sel='<div class="fld"><label for="opsel">Operation</label><select id="opsel">'+Object.values(OPS).filter(x=>x.tab===S.tab).map(x=>'<option value="'+x.id+'"'+(x.id===S.op?' selected':'')+'>'+esc(x.label)+'</option>').join('')+'</select></div>';
  const fields=o.opts.filter(d=>!d.show||d.show(v)).map(d=>{
    const id='f_'+d.k;let h='<div class="fld">';
    if(d.t==='check')return '<label class="ck"><input type="checkbox" data-k="'+d.k+'"'+(v[d.k]?' checked':'')+'> '+esc(d.label)+'</label>';
    h+='<label for="'+id+'">'+esc(d.label)+(d.t==='range'?' <span style="color:var(--tx2);font-weight:400">· '+v[d.k]+'</span>':'')+'</label>';
    if(d.t==='select')h+='<select id="'+id+'" data-k="'+d.k+'">'+d.o.map(x=>'<option value="'+esc(x[0])+'"'+(String(v[d.k])===String(x[0])?' selected':'')+'>'+esc(x[1])+'</option>').join('')+'</select>';
    else if(d.t==='seg')h+='<div class="seg">'+d.o.map(x=>'<button data-k="'+d.k+'" data-v="'+esc(x[0])+'" aria-pressed="'+(String(v[d.k])===String(x[0]))+'">'+esc(x[1])+'</button>').join('')+'</div>';
    else if(d.t==='text')h+='<input type="text" id="'+id+'" data-k="'+d.k+'" value="'+esc(v[d.k]||'')+'" autocomplete="off">';
    else if(d.t==='number')h+='<input type="number" id="'+id+'" data-k="'+d.k+'" value="'+esc(v[d.k])+'" min="'+(d.min||1)+'">';
    else if(d.t==='range')h+='<input type="range" id="'+id+'" data-k="'+d.k+'" min="'+d.min+'" max="'+d.max+'" value="'+v[d.k]+'">';
    if(d.hint)h+='<div class="hint">'+esc(d.hint)+'</div>';
    return h+'</div>';
  }).join('');
  const html='<h3>Settings</h3>'+sel+'<div class="desc">'+o.desc+'</div>'+fields+'<div class="note">Files are processed locally in your browser — nothing is uploaded.</div>';
  const side=$('#side');
  // avoid rebuilding while typing in a text field
  if(document.activeElement&&side.contains(document.activeElement)&&document.activeElement.type==='text'&&side.dataset.op===o.id&&side.dataset.sig===JSON.stringify(o.opts.filter(d=>!d.show||d.show(v)).map(d=>d.k)))return;
  side.dataset.op=o.id;side.dataset.sig=JSON.stringify(o.opts.filter(d=>!d.show||d.show(v)).map(d=>d.k));
  side.innerHTML=html;
}

/* ===================== run ===================== */
function uniqueName(name){
  if(!S.results.some(r=>r.name===name))return name;
  const b=base(name),e=ext(name)?'.'+ext(name):'';let i=2;while(S.results.some(r=>r.name===b+' ('+i+')'+e))i++;return b+' ('+i+')'+e;
}
async function run(){
  const o=curOp();const v=Object.assign({},optsFor(o.id));
  const todo=S.files.filter(compat);if(todo.length<(o.min||1)||S.busy)return;
  S.busy=true;S.results=[];S.files.forEach(f=>{f.st='ready';f.msg='';});render();
  const bar=$('#bar');bar.style.transform='scaleX(0)';
  const push=outs=>outs.forEach(r=>{r.name=uniqueName(r.name);S.results.push(r);});
  try{
    if(o.mode==='all'){
      todo.forEach(f=>f.st='run');render();await tick();
      try{push(await o.run(todo.map(f=>f.file),v,{progress:p=>bar.style.transform='scaleX('+p+')'}));todo.forEach(f=>{f.st='done';f.msg='Done';});}
      catch(e){console.error(e);todo.forEach(f=>{f.st='err';f.msg=e.message||String(e);});toast('Error: '+(e.message||e),6000);}
    }else{
      for(let i=0;i<todo.length;i++){
        const f=todo[i];f.st='run';render();await tick();
        const ctx={progress:p=>bar.style.transform='scaleX('+((i+p)/todo.length)+')',note:''};
        try{const outs=await o.run(f.file,v,ctx);push(outs);f.st='done';f.msg=ctx.note||(outs.length>1?outs.length+' files':'Done');}
        catch(e){console.error(e);f.st='err';f.msg=e.message||String(e);}
        bar.style.transform='scaleX('+((i+1)/todo.length)+')';
      }
    }
  }finally{S.busy=false;render();setTimeout(()=>{bar.style.transform='scaleX(0)';},600);}
  const bad=S.files.filter(f=>f.st==='err').length;
  if(S.results.length)toast(S.results.length+' file'+(S.results.length>1?'s':'')+' ready'+(bad?' · '+bad+' failed':''));else if(bad)toast('Conversion failed — see the status column',5000);
}
function dl(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},4000);}
async function dlAll(){
  const Z=await lib('jszip');const z=new Z();S.results.forEach(r=>z.file(r.name,r.blob));
  const blob=await z.generateAsync({type:'blob',compression:'DEFLATE'});dl(blob,'converted_'+new Date().toISOString().slice(0,10)+'.zip');
}

/* ===================== events ===================== */
document.addEventListener('DOMContentLoaded',()=>{
  if(/embedded/.test(location.search)||window.self!==window.top)document.body.classList.add('embedded');
  const main=$('main');
  $('#tabs').addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b&&!S.busy)setTab(b.dataset.tab);});
  $('#pgrid').addEventListener('click',e=>{const b=e.target.closest('[data-preset]');if(b&&!S.busy)setOp(b.dataset.preset);});
  $('#add').onclick=$('#add2').onclick=()=>$('#file-in').click();
  $('#file-in').onchange=e=>{addFiles(e.target.files);e.target.value='';};
  $('#run').onclick=run;
  $('#clear').onclick=()=>{S.files=[];S.results=[];render();};
  $('#dlall').onclick=dlAll;
  $('#list').addEventListener('click',e=>{
    const b=e.target.closest('[data-a]');if(!b||S.busy)return;const id=+b.closest('li').dataset.id;const i=S.files.findIndex(f=>f.id===id);
    if(b.dataset.a==='rm')S.files.splice(i,1);
    else{const j=b.dataset.a==='up'?i-1:i+1;if(j>=0&&j<S.files.length){const t=S.files[i];S.files[i]=S.files[j];S.files[j]=t;}}
    S.results=[];render();
  });
  $('#outs').addEventListener('click',e=>{const b=e.target.closest('[data-dl]');if(b){const r=S.results[+b.dataset.dl];dl(r.blob,r.name);}});
  const side=$('#side');
  side.addEventListener('change',e=>{
    if(e.target.id==='opsel'){setOp(e.target.value);return;}
    const k=e.target.dataset.k;if(!k)return;const v=optsFor(S.op);
    v[k]=e.target.type==='checkbox'?e.target.checked:e.target.value;renderPanel();
  });
  side.addEventListener('input',e=>{const k=e.target.dataset.k;if(!k)return;const v=optsFor(S.op);
    if(e.target.type==='text'||e.target.type==='number')v[k]=e.target.value;
    else if(e.target.type==='range'){v[k]=e.target.value;const l=e.target.previousElementSibling;if(l)l.innerHTML=l.innerHTML.replace(/·\s*\d+/,'· '+e.target.value);}});
  side.addEventListener('click',e=>{const b=e.target.closest('.seg button');if(!b)return;optsFor(S.op)[b.dataset.k]=b.dataset.v;renderPanel();});
  ['dragenter','dragover'].forEach(t=>main.addEventListener(t,e=>{e.preventDefault();main.classList.add('drag');}));
  ['dragleave','drop'].forEach(t=>main.addEventListener(t,e=>{if(t==='dragleave'&&main.contains(e.relatedTarget))return;e.preventDefault();main.classList.remove('drag');}));
  main.addEventListener('drop',e=>{if(!S.busy&&e.dataTransfer&&e.dataTransfer.files.length)addFiles(e.dataTransfer.files);});
  window.addEventListener('dragover',e=>e.preventDefault());window.addEventListener('drop',e=>e.preventDefault());
  render();
  window.__S=S;window.__OPS=OPS;
});
