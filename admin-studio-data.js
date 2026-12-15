(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  const limit=2*1024*1024;
  const check=value=>{if(!value)throw Error('This result cannot be previewed safely. Download it to inspect it locally.');};
  const plain=v=>v===null||typeof v==='boolean'||Number.isFinite(v)||typeof v==='string'&&v.length<=4096;
  const clean=s=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'�');
  const number=v=>Number.isFinite(v)?String(Number(v.toPrecision(6))):'—';
  function table(title,columns,rows,note){
    check(Array.isArray(columns)&&columns.length>0&&columns.length<=128&&
      columns.every(c=>typeof c==='string'&&c.length>0&&c.length<=160)&&new Set(columns).size===columns.length&&
      Array.isArray(rows)&&rows.length<=25000&&rows.length*columns.length<=150000&&
      rows.every(r=>Array.isArray(r)&&r.length===columns.length&&r.every(plain)));
    return {title,columns,rows,note};
  }

  // Read the canonical CSV emitted by Work. This is a viewer only. Nothing
  // in a cell can become a link, formula, selector, HTML or a new request.
  function csv(raw){
    const lines=[];
    let record=[],quoted=false,end=false,field='',cells=0;
    function push(){
      check(record.length<128&&++cells<=150128);
      record.push(field);field='';end=false;
    }
    function line(){
      push();
      check(lines.length<=25000);
      lines.push(record);record=[];
    }
    for(let i=0;i<raw.length;i++){
      const c=raw[i];
      if(quoted){
        if(c==='"'){
          if(raw[i+1]==='"'){i++;field+='"';}
          else {quoted=false;end=true;}
        }else field+=c;
      }else if(c===',')push();
      else if(c==='\r'||c==='\n'){
        if(c==='\r'&&raw[i+1]==='\n')i++;
        line();
      }else if(c==='"'){
        check(!field&&!end);quoted=true;
      }else{
        check(!end);field+=c;
      }
      check(field.length<=4096);
    }
    check(!quoted);
    if(record.length||field||end)line();
    return table('Table',lines.shift(),lines);
  }
  function describe(raw,mime){
    check(raw&&raw.length<=limit);
    if(mime==='text/csv')return csv(raw);
    check(mime==='application/json');
    const d=JSON.parse(raw);
    if(d?.kind==='table'&&d.workflow==='rows-v1'&&d.schema===1){
      check(Number.isSafeInteger(d.input_rows)&&d.input_rows>=0&&d.input_rows<=25000);
      return table('Table',d.columns,d.rows,'Source file · '+d.input_rows.toLocaleString('en-US')+' rows');
    }
    if(d?.schema===1&&['numeric-summary','linear-model','predictions'].includes(d.kind)){
      check(Number.isInteger(d.rows)&&d.rows>0&&d.rows<=100000&&Array.isArray(d.features)&&d.features.length>0&&
        d.features.length<=256&&d.features.every(f=>typeof f==='string'&&f.length<=48));
      const series=(name,n)=>Array.isArray(d[name])&&d[name].length===n&&d[name].every(Number.isFinite);
      if(d.kind==='predictions'){
        const probability=d.unit==='probability';
        check(d.rows<=2048&&series('predictions',d.rows)&&(probability||d.unit==='value')&&
          (!probability||d.predictions.every(v=>v>=0&&v<=1)));
        return table('Predictions',['Row',probability?'Probability':'Value'],
          d.predictions.map((v,i)=>[i+1,v]),'Model estimates in the same order as the input.');
      }
      const summary=d.kind==='numeric-summary';
      const keys=summary?['minimum','mean','maximum','stddev']:['coefficients','center','scale'];
      check(keys.every(k=>series(k,d.features.length)));
      const values=d.features.map((feature,i)=>[feature,...keys.map(k=>d[k][i])]);
      if(summary)return table('Column statistics',['Column','Minimum','Mean','Maximum','Std. dev.'],values,
        d.rows.toLocaleString('en-US')+' observations · Population standard deviation');
      const e=d.evaluation;
      check(e&&Number.isFinite(d.bias)&&typeof d.target==='string'&&d.target.length<=48&&
        Number.isInteger(e.test_rows)&&e.test_rows>0&&e.training_rows+e.test_rows===d.rows);
      const binary=d.workflow==='logistic-v1';
      check(binary?Number.isFinite(e.accuracy)&&Number.isFinite(e.log_loss):
        d.workflow==='ridge-v1'&&Number.isFinite(e.rmse)&&Number.isFinite(e.mae));
      const metrics=binary?'Accuracy '+number(e.accuracy*100)+'% · Log loss '+number(e.log_loss):
        'RMSE '+number(e.rmse)+' · Mean absolute error '+number(e.mae);
      return table(binary?'Binary classification':'Ridge regression',['Feature','Coefficient','Center','Scale'],values,
        'Target '+clean(d.target)+' · '+e.training_rows+' training rows · '+e.test_rows+' test rows\n'+metrics+
        '\nCoefficients use standardized inputs. Intercept '+number(d.bias)+'.');
    }
    // Keep generic JSON literal, including any instructions it may contain.
    return {literal:clean(raw.slice(0,16000)),short:raw.length>16000};
  }
  function inspect(buffer,mime){
    try{
      check(buffer.byteLength<=limit);
      return describe(new TextDecoder('utf-8',{fatal:true}).decode(buffer),mime);
    }catch{check(false);}
  }
  function observation(ctx,d){
    check(Array.isArray(d.values)&&d.values.length<=40&&Array.isArray(d.fields)&&d.fields.length<=8);
    const rows=d.values.map(item=>d.fields.map(k=>Object.hasOwn(item,k)?item[k]:undefined));
    render(ctx,table('Observed rows',d.fields,rows));
  }
  function preview(ctx){
    render(ctx,inspect(ctx.buffer,ctx.mime));
  }
  function render({content,node,button},data){
    const root=node('section','st-table-preview');
    if(data.literal!==undefined){
      root.append(node('p','st-muted',data.short?'First 16,000 characters · Download for the full result.':'JSON result'),
        node('pre','st-table-literal',data.literal));
      content.append(root);
      return;
    }
    const {title,columns,rows,note}=data;
    const head=node('div','st-table-title');
    head.append(node('strong',null,title),node('span','st-muted',
      rows.length.toLocaleString('en-US')+(rows.length===1?' row':' rows')+' × '+columns.length+(columns.length===1?' column':' columns')));
    root.append(head);
    if(note)root.append(node('p','st-muted',note));
    const viewport=node('div','st-table-scroll');
    viewport.tabIndex=0;
    viewport.setAttribute('role','region');
    viewport.setAttribute('aria-label','Scrollable result');
    const grid=node('table','st-table-grid');
    grid.setAttribute('aria-label',title);
    const thead=node('thead'),header=node('tr'),body=node('tbody');
    for(const column of columns){
      const cell=node('th',null,clean(column));
      cell.scope='col';header.append(cell);
    }
    thead.append(header);grid.append(thead,body);viewport.append(grid);
    const pageSize=10,more=rows.length>pageSize;
    let matches=rows,first=0;
    const controls=node('div','st-table-pager'),range=node('span','st-muted');
    range.setAttribute('role','status');
    const previous=button('Previous','st-text-button',()=>{first=Math.max(0,first-pageSize);paint();});
    const next=button('Next','st-text-button',()=>{if(first+pageSize<matches.length)first+=pageSize;paint();});
    controls.append(previous,range,next);
    const paint=()=>{
      body.replaceChildren();
      const end=Math.min(matches.length,first+pageSize);
      for(const row of matches.slice(first,end)){
        const tr=node('tr');
        for(const v of row){
          const td=node('td',typeof v==='number'?'is-numeric':null,v===null?'—':clean(String(v)));
          if(v===null)td.setAttribute('aria-label','Missing value');
          tr.append(td);
        }
        body.append(tr);
      }
      if(!matches.length){
        const tr=node('tr'),empty=node('td','st-muted',rows.length?'No matching rows.':'No rows returned.');
        empty.colSpan=columns.length;tr.append(empty);body.append(tr);
      }
      viewport.scrollTop=0;
      previous.disabled=first===0;next.disabled=end>=matches.length;
      range.textContent=matches.length?(first+1)+'–'+end+' of '+matches.length:'0 rows';
    };
    if(more){
      const search=node('input','st-table-search');
      search.type='search';search.autocomplete='off';search.maxLength=128;
      search.placeholder='Search rows';search.setAttribute('aria-label','Search rows');
      search.spellcheck=false;
      search.addEventListener('input',()=>{
        const q=search.value.trim().toLowerCase();
        matches=q?rows.filter(row=>row.some(v=>v!==null&&String(v).toLowerCase().includes(q))):rows;
        first=0;paint();
      });
      root.append(search);
    }
    root.append(viewport);
    if(more)root.append(controls);
    paint();
    content.append(root);
  }
  modules.dataPreview={preview,inspect,observation};
})();
