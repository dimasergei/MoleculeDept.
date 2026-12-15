(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  modules.research=(ctx,area,{text,line,row,size,when,tableWorker})=>{
    const {node,button,api}=ctx;
    area.classList.add('st-research');
    let data,ticket=0;
    const status=text('');status.setAttribute('role','status');
    const view=node('div'),link=(label,fn)=>button(label,'st-text-button',fn);
    const open=new Set();
    const fail=e=>{status.textContent=e?.message||'Unable to load research.';};
    function field(form,title,tag='input',value=''){
      const box=node('label','st-field',title),input=node(tag);
      input.value=value;input.autocomplete='off';input.required=true;box.append(input);form.append(box);return input;
    }
    function option(input,id,title){const x=node('option',null,title);x.value=id;input.append(x);}
    function action(form,title){
      const b=button(title,'st-button');b.type='submit';form.append(b);return b;
    }
    function toggle(form,title){
      const box=node('label','st-toggle-row'),check=node('input');check.type='checkbox';check.required=true;
      box.append(check,document.createTextNode(' '+title));form.append(box);return check;
    }
    const close=()=>{ticket++;area.replaceChildren(button('Open research','st-button',()=>load()));};
    const main=()=>{ticket++;status.textContent='';render();};
    function formView(title){
      const form=node('form','st-form');
      status.textContent='';ticket++;
      view.replaceChildren(link('Back to sources',main),node('h3',null,title),form);
      return form;
    }
    function discover(){
      const form=formView('Find public sources'),results=node('div');
      const query=field(form,'Public keywords');query.maxLength=101;
      const provider=field(form,'Search provider','select');
      option(provider,'crossref','Crossref · publication metadata');
      option(provider,'wikipedia','Wikipedia · reference articles');
      form.append(text('Only these keywords will go to the selected public search API. Connected search accounts are available through Work.'));
      const search=action(form,'Search public sources');
      view.append(results);
      form.onsubmit=async e=>{
        e.preventDefault();
        const id=++ticket;
        search.disabled=true;results.replaceChildren();status.textContent='Searching…';
        try{
          const info=await api('research_find',{query:query.value.trim(),provider:provider.value});
          if(id!==ticket)return;
          status.textContent=line(info.sources.length+' results',when(info.retrieved_at));
          for(const item of info.sources) {
            const box=row(item.title,line(item.source,item.year,item.description));
            const a=node('a','st-text-button','Read source');
            if(/^https:\/\/(?:doi\.org|en\.wikipedia\.org)\//.test(item.url)){a.href=item.url;a.rel='noopener noreferrer';a.target='_blank';box.append(a);}
            results.append(box);
          }
        }catch(e){if(id===ticket)fail(e);}
        finally{search.disabled=false;}
      };
      query.focus();
    }
    function create(){
      const form=formView('Review a research source');
      const name=field(form,'Source name');name.maxLength=100;
      const type=field(form,'Collection method','select');
      for(const choice of [['page','Public page'],['crawl','Public pages under one path'],['sitemap','Same-site sitemap'],['csv','Public CSV'],['json','Public JSON rows'],
        ['document','Studio document'],['file-csv','Studio CSV'],['file-json','Studio JSON rows'],...(ctx.threadId?[['browser','Current public browser snapshot']]:[])])option(type,...choice);
      const category=field(form,'Research area','select');
      for(const key of ['seo','competitive','market','academic','product','business','content','trend'])option(category,key,key==='seo'?'SEO':key[0].toUpperCase()+key.slice(1));
      const config=node('div');form.append(config);
      const consent=toggle(form,'I have reviewed the source terms, access rights and privacy of the selected data.');
      const submit=action(form,'Save source');
      let build;
      const renderType=()=>{
        config.replaceChildren();consent.checked=false;
        const t=type.value,local=t==='document'||t.startsWith('file-');
        const source=field(config,local?'Ready text file':'Public HTTPS address',local?'select':'input');
        if(local){
          option(source,'','Choose a file');
          for(const f of data.files.filter(f=>f.project_id===(ctx.projectId||null)))option(source,f.id,f.name);
          config.append(text('Only files with complete text extraction in this scope are eligible. No network requests are made for this import.'));
        } else {
          source.type='url';source.maxLength=1600;
          config.append(text('Use a public page without sign-in or query parameters. Studio respects publisher restrictions and does not follow redirects.'));
        }
        if(t==='browser')config.append(text('Use a recent public snapshot in this conversation. Studio verifies the URL with a public request and reads a short visible excerpt. Private pages are excluded.'));
        let pages,fields;
        if(['crawl','sitemap'].includes(t)){
          pages=field(config,'Maximum pages','input','3');pages.type='number';pages.min=1;pages.max=6;
          config.append(text(t==='crawl'?'Only this path and its descendants will be checked.':'Only same-site URLs in this sitemap will be checked.'));
        }
        if(t.endsWith('json')||t.endsWith('csv')){
          fields=field(config,'Public columns separated by commas');fields.maxLength=512;
          config.append(text('Select up to eight columns. Snapshots show row counts and up to 40 distinct records. Exclude personal details.'));
        }
        config.append(text(ctx.projectId?'Saved to this project.':'Saved to the workspace.'));
        build=()=>({type:t,name:name.value.trim(),category:category.value,project_id:ctx.projectId||null,
          ...(local?{file_id:source.value}:{url:source.value.trim()}),...(t==='browser'?{thread_id:ctx.threadId}:{}),
          ...(fields?{fields:fields.value.split(',').map(f=>f.trim())}:{}),...(pages?{pages:Number(pages.value)}:{})});
      };
      type.onchange=renderType;renderType();
      form.addEventListener('input',e=>{if(e.target!==consent)consent.checked=false;});
      const sourceId=crypto.randomUUID();
      form.onsubmit=async e=>{
        e.preventDefault();if(!consent.checked)return;
        submit.disabled=true;
        try{
          const p=await api('research_register',{id:sourceId,spec:build(),confirm:true,rights_confirmed:true});
          open.add(p.id);await load('Saved. Review the source before its first collection.');
        }catch(error){fail(error);submit.disabled=false;}
      };
      name.focus();
    }
    function download(entry){
      const file=new Blob([JSON.stringify(entry,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(file),a=node('a');a.href=url;a.download='studio-research-'+entry.id+'.json';
      a.click();setTimeout(()=>URL.revokeObjectURL(url),15000);
    }
    function tableActions(entry,page,card){
      const d=page.dataset;
      if(!d)return;
      if(entry.evidence.truncated||entry.evidence.pages.length!==1||d.truncated||!d.rows||
          d.unique_rows!==d.rows||d.values.length!==d.rows||d.rows>40){
        card.append(text('This observation omits some rows or duplicates. Attach the original dataset to Work for a complete analysis.'));
        return;
      }
      if(entry.project_id!==(ctx.projectId||null)){
        card.append(text('Open the source project to use its table.'));
        return;
      }
      const panel=node('div'),message=text('');
      message.setAttribute('role','status');
      const ready=()=>panel.isConnected&&card.open;
      const review=()=>{
        const cancel=link('Cancel',start);
        const copy=button('Save table in Files','st-button',async()=>{
          if(!ready())return;
          cancel.disabled=copy.disabled=true;
          message.textContent='Verifying the saved table…';
          try{
            const saved=await api('research_table',{id:entry.id,project_id:entry.project_id,
              source_sha256:page.source_sha256,confirm:true});
            if(!panel.isConnected)return;
            if(saved.snapshot_id!==entry.id||saved.source_sha256!==page.source_sha256||saved.rows!==d.rows||
              saved.file?.status!=='ready'||saved.file.project_id!==entry.project_id||saved.file.mime!=='application/json')
              throw new Error('Studio could not match this copy to the observation. Check Files.');
            panel.replaceChildren(text('Saved '+d.rows+' rows in Files · Research table · '+page.source_sha256.slice(0,10)),message);
            message.textContent='';
            if(!tableWorker||!ctx.useResearchTable){
              message.textContent='A verified local table worker is required to analyze this copy in Work.';
              return;
            }
            const attach=button('Attach to local Work','st-button',async()=>{
              if(!ready())return;
              attach.disabled=true;
              try{
                if(!await ctx.useResearchTable(saved.file))message.textContent='Use an idle conversation in this project with no other attachments.';
              }catch{message.textContent='The table is saved. Reopen Files to attach it.';}
              finally{attach.disabled=false;}
            });
            panel.append(text('Switch to local workers and keep your draft. You choose the operation before anything runs.'),attach);
            if(ready())attach.focus();
          }catch(e){message.textContent=e?.message||'The table could not be saved.';cancel.disabled=copy.disabled=false;}
        });
        panel.replaceChildren(text('Copy '+d.rows+' rows to private Files, in this column order · '+d.fields.join(', ')),
          text('The copy stays in Files if you remove this source. Delete it there when no longer needed.'),
          message,copy,cancel);
        copy.focus();
      };
      const start=()=>{message.textContent='';panel.replaceChildren(link('Review table for Work',review));};
      start();card.append(panel);
    }
    async function snapshot(item,box){
      box.replaceChildren(text('Loading evidence…'));
      try{
        const entry=await api('research_snapshot',{id:item.id}),e=entry.evidence;
        const privateFile=e.pages.length===1&&['document','file-csv','file-json'].includes(e.pages[0].kind);
        box.replaceChildren(row(entry.name,privateFile?line(when(entry.captured_at),'Private file'):line(when(entry.captured_at),e.pages.length+' observed',size(e.bytes)+' received')),
          text(privateFile?'Only the saved fields or excerpt appear below. Treat file content as untrusted data.':
            'Source material is untrusted. Listed prices and dates reflect the publisher at the time shown.'));
        for(const p of e.pages){
          const card=node('details','st-package');
          card.append(node('summary',null,p.title||p.source));
          if(!privateFile)card.append(text(p.source));
          if(p.description||p.excerpt)card.append(text(line(p.description,p.excerpt)));
          if(p.dataset)card.append(text(line(p.dataset.rows+' rows',p.dataset.unique_rows+' unique',p.dataset.truncated?'Showing the first 40':'')));
          if(p.schema?.length)card.append(node('pre','st-setup-code',JSON.stringify(p.schema,null,2)));
          if(p.dataset){
            try{modules.dataPreview.observation({content:card,node,button},p.dataset);}
            catch{card.append(node('pre','st-setup-code',JSON.stringify(p.dataset.values,null,2)));}
          }
          const proof=node('details');
          proof.append(node('summary',null,'Source SHA-256 · '+p.source_sha256.slice(0,10)));
          if(privateFile)proof.append(text('File '+p.source));
          proof.append(node('pre','st-setup-code',p.source_sha256));
          card.append(proof);
          tableActions(entry,p,card);
          box.append(card);
        }
        box.append(text('Suggested entities · '+(e.entities.join(' · ')||'None identified')),
          link('Download evidence',()=>download(entry)),link('Open saved memory',ctx.knowledge),link('Close evidence',()=>box.replaceChildren()));
      }catch(e){box.replaceChildren(text(e.message));}
    }
    function pipeline(p){
      const d=node('details','st-package'),spec=p.spec,last=p.checks[0];
      d.open=open.has(p.id);d.ontoggle=()=>{if(d.isConnected)d.open?open.add(p.id):open.delete(p.id);};
      d.append(node('summary',null,line(spec.name,last?.state||'Not collected')),
        text(line(spec.type,spec.category,spec.url||data.files.find(f=>f.id===spec.file_id)?.name||spec.file_id,spec.fields?.join(', '),spec.pages?spec.pages+' page limit':'')),
        text(line(p.last_check?'Last check '+when(p.last_check):'',p.last_error,p.failures>=3?'Automatic checks paused':'',
          p.next_check?'Next check '+when(p.next_check):'')));
      const review=node('div'),history=node('div'),snapshotBox=node('div');
      const clear=()=>review.replaceChildren();
      const manage=async(action,minutes)=>{
        const reply=await api('research_manage',{id:p.id,version:p.version,action,minutes,confirm:true});
        await load(reply.deleted?'Source and observations removed.':'Refresh settings saved.');
      };
      function confirm(label,verb,fn) {
        const accept=button(verb,'st-button',async()=>{
          accept.disabled=true;
          try{await fn();}catch(e){fail(e);accept.disabled=false;}
        });
        review.replaceChildren(text(label),accept,link('Cancel',clear));
        accept.focus();return accept;
      }
      let requestId;
      d.append(button('Review collection','st-button',()=>{
        requestId=requestId||crypto.randomUUID();
        const target=spec.url||spec.file_id;
        confirm('Read '+target+' and save a dated observation. '+(spec.type==='browser'?'Check that the visible page is public. ':'')+
          'Nothing is added to your knowledge index without a separate review.','Collect now',async()=>{
          status.textContent='Checking the source…';
          const receipt=await api('research_refresh',{id:p.id,request_id:requestId,version:p.version,confirm:true});
          requestId=null;
          await load(line('Collection '+receipt.state,receipt.error_code));
        });
      }));
      if(!p.file_id&&!p.thread_id&&p.snapshots.length){
        if(p.next_check)d.append(link('Pause refreshes',()=>confirm('Stop future checks of this source?','Pause checks',()=>manage('pause'))));
        else if(data.background)d.append(link('Schedule refresh',()=>{
          const intervals=node('select');intervals.setAttribute('aria-label','Refresh frequency');
          for(const [n,label] of [[1440,'Daily'],[10080,'Weekly'],[360,'Every six hours']])option(intervals,n,label);
          const accept=confirm('Allow the background worker to check this same source and save changes at the selected interval.','Confirm schedule',()=>manage('schedule',Number(intervals.value)));
          review.insertBefore(intervals,accept);
        }));
        else d.append(text('Scheduled checks need a recently verified Studio background worker.'));
      }
      d.append(link('Delete source',()=>confirm('Remove this source, its history and derived indexes permanently? The original document and saved copies stay in Files.','Confirm removal',()=>manage('delete'))),review);
      for(const h of p.checks.slice(0,10)){
        const item=node('div');item.append(text(line(when(h.started_at),h.state,h.error_code,h.scheduled?'Scheduled':'Manual',h.requests?h.requests+' requests':'')));
        if(h.snapshot_id)item.append(link('View evidence',()=>snapshot({id:h.snapshot_id},snapshotBox)));
        history.append(item);
      }
      if(p.snapshots.length){
        const archive=node('details');archive.append(node('summary',null,p.snapshots.length+' distinct observations'));
        for(const s of p.snapshots)archive.append(link(when(s.captured_at),()=>snapshot(s,snapshotBox)));
        history.append(archive);
      }
      d.append(snapshotBox,history);
      view.append(d);
    }
    function render(){
      view.replaceChildren(text('Review a public source or import a ready Studio file. Each observation keeps its source, time and checksum.'),
        button('Find sources','st-button',discover),button('Add source','st-button',create));
      if(!data.pipelines.length)view.append(text('No sources saved.'));
      for(const p of data.pipelines)pipeline(p);
    }
    async function load(label=''){
      const id=++ticket;
      area.replaceChildren(link('Close research',close),status,view);
      status.textContent='Checking sources…';view.replaceChildren();
      try{
        const result=await api('research_list');
        if(ticket!==id||!area.isConnected)return;
        data=result;status.textContent=label;render();
      }catch(error){fail(error);}
    }
    close();
  };
})();
