(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  modules.knowledge=(ctx,body,{projects,request,confirm,perform})=>{
    const {node,button}=ctx;
    const area=node('section','st-knowledge');
    body.append(area);
    const note=s=>node('p','st-muted',s);
    const line=(...v)=>v.filter(Boolean).join(' · ');
    const action=(name,fn)=>button(name,'st-text-button',fn);
    const label=(form,title,tag='input',value='',required=true)=>{
      const box=node('label','st-field',title),input=node(tag);
      input.value=value;input.required=required;input.autocomplete='off';
      box.append(input);form.append(box);return input;
    };
    const add=(select,id,text)=>{const o=node('option',null,text);o.value=id;select.append(o);};
    const submit=(form,title)=>{const b=button(title,'st-button');b.type='submit';form.append(b);return b;};
    const message=note('');message.setAttribute('role','status');
    const title=node('strong',null,'Knowledge library');
    let library,sequence=0;
    const current=id=>area.isConnected&&id===sequence;
    const tell=err=>{message.textContent=err?.message||'Could not reach the knowledge library.';};
    const close=()=>{sequence++;area.replaceChildren(button('Knowledge library','st-button',()=>load()));};
    const home=()=>load();
    function view(){
      sequence++;
      const panel=node('div');
      area.replaceChildren(title,action('Back to library',home),message,panel);message.textContent='';
      return panel;
    }
    function scopeName(v) {
      const target=v.target||v.project_id||v.thread_id||v.capability_id;
      if(!target)return v.scope;
      const name=projects.find(p=>p.id===target)?.name||library.sources.find(s=>s.id===target)?.title;
      return line(v.scope,name||target);
    }
    function graph(panel,edges) {
      if(!edges.length)return;
      const d=node('details');
      d.append(node('summary',null,'Suggested relationships'),note('Based on names mentioned together. Check these in the original source.'));
      for(const edge of edges)d.append(note(edge.from+' · '+edge.relation+' · '+edge.to));
      panel.append(d);
    }
    async function review(body,origin){
      const ticket=++sequence;origin.disabled=true;message.textContent='Preparing a local preview…';
      try{
        const data=await request('knowledge_preview',body);
        if(!data||!current(ticket))return;
        const panel=view();
        panel.append(node('h3',null,data.title),note(line(data.kind,scopeName(data),data.characters.toLocaleString()+' characters')),
          note(data.summary),note(line(data.sections+' passages',data.encoder)),note(data.entities.join(' · ')));
        graph(panel,data.relationships);
        panel.append(note('Save a private, searchable copy of the full selected text. Review the source for private details first. Work asks before sharing excerpts with its selected model.'));
        const save=button('Confirm and index','st-button',async()=>{
          save.disabled=true;
          const result=await perform('knowledge_save',{...body,confirm:true,digest:data.digest});
          if(result)await load(result.duplicate?'Already in the library.':'Indexed version '+result.version+'.');
          else save.disabled=false;
        });
        panel.append(save,action('Cancel',home));
      }catch(e){if(current(ticket))tell(e);}
      finally{origin.disabled=false;}
    }
    function edit(item,old){
      const panel=view(),form=node('form','st-form');
      const source=item?.kind&&item.kind!=='note';
      panel.append(note(source?'Change the library title or summary. The original source stays unchanged. Saving also re-indexes the current source.':
        'Keep private details and credentials out of indexed notes.'),form);
      const title=label(form,'Library title','input',item?.title);title.maxLength=120;
      const content=label(form,source?'Summary':'Note text','textarea',source?item.summary:old?.note);
      content.maxLength=source?1200:8000;content.rows=5;
      let select;
      if(!item){
        select=label(form,'Access scope','select');
        add(select,'workspace','Workspace');add(select,'owner','Global owner knowledge');
        if(ctx.thread().id)add(select,'conversation/'+ctx.thread().id,'This conversation');
        for(const p of projects.filter(p=>!p.archived))add(select,'project/'+p.id,'Project · '+p.name);
        for(const s of library.sources.filter(s=>s.kind==='capability'))add(select,'capability/'+s.id,'Capability · '+s.title);
        if(ctx.projectId()&&[...select.options].some(o=>o.value==='project/'+ctx.projectId()))select.value='project/'+ctx.projectId();
      }
      const next=submit(form,'Preview note');
      form.onsubmit=e=>{
        e.preventDefault();
        const common={title:title.value.trim(),...(item?{id:item.id,version:item.version}:{})};
        if(source)return review({...common,kind:item.kind,source_id:item.source_id,summary:content.value},next);
        const [scope,target]=select?select.value.split('/'):[item.scope,item.project_id||item.thread_id||item.capability_id];
        return review({...common,kind:'note',scope,target:target||null,content:content.value},next);
      };
      title.focus();
    }
    async function history(item,editing=false){
      const ticket=++sequence;
      try{
        const data=await request('knowledge_history',{id:item.id});
        if(!data||!current(ticket))return;
        if(data.versions[0]?.version!==item.version)return load('This entry changed. Review its latest version.');
        if(editing)return edit(item,data.versions[0]);
        const panel=view();
        for(const v of data.versions)panel.append(node('strong',null,line('Version '+v.version,v.title)),
          note(new Date(v.updated_at).toLocaleString()),note(v.note||v.summary),note(v.encoder));
      }catch(e){tell(e);}
    }
    function card(panel,v) {
      const d=node('details','st-package');
      d.append(node('summary',null,line(v.title,'v'+v.version)),note(line(v.kind,scopeName(v),new Date(v.updated_at).toLocaleString())),
        note(v.summary),note(v.entities.join(' · ')),note(line('Indexed with '+v.encoder,v.source_id)));
      if(library.enabled){
        d.append(action('Edit',()=>history(v,true)),action('Version history',()=>history(v)));
        if(v.kind!=='note')d.append(action('Preview latest source',e=>review({kind:v.kind,source_id:v.source_id,id:v.id,version:v.version},e.currentTarget)));
      }
      d.append(action('Delete index',()=>confirm('Delete this indexed copy, its embeddings and all its versions? Original files, conversations and saved memories stay in place.',
        ()=>perform('knowledge_delete',{id:v.id,version:v.version,confirm:true},'Index removed.'))));
      panel.append(d);
    }
    function indexSource(){
      const panel=view(),form=node('form','st-form');
      panel.append(note('Choose one source to preview. A conversation includes visible text only. Jobs contribute verified runtime details without the prompt or output.'),form);
      const select=label(form,'Source to index','select');
      add(select,'','Choose a source');
      for(const s of library.sources)add(select,s.kind+'/'+s.id,line(s.kind,s.title));
      const next=submit(form,'Preview source');
      form.onsubmit=e=>{
        e.preventDefault();
        const [kind,source_id]=select.value.split('/');
        const prev=library.entries.find(k=>k.kind===kind&&k.source_id===source_id);
        review({kind,source_id,...(prev?{id:prev.id,version:prev.version}:{})},next);
      };
    }
    function find(panel){
      const form=node('form','st-form'),result=node('div');
      const query=label(form,'Search knowledge');query.maxLength=512;
      const select=label(form,'Search within','select');
      add(select,'here','Current context and shared notes');
      add(select,'workspace','Workspace');add(select,'owner','Global owner knowledge');
      if(ctx.thread().id)add(select,'conversation/'+ctx.thread().id,'This conversation');
      for(const p of projects.filter(p=>!p.archived))add(select,'project/'+p.id,'Project · '+p.name);
      for(const v of library.entries.filter(k=>k.capability_id))add(select,'capability/'+v.capability_id,'Capability · '+scopeName(v));
      for(const v of library.entries.filter(k=>k.kind==='conversation'&&k.thread_id!==ctx.thread().id))
        add(select,'conversation/'+v.thread_id,'Conversation · '+v.title);
      add(select,'projects','All active projects');
      const go=submit(form,'Search index');
      const search=async(term,entity)=>{
        const ticket=++sequence;
        const [scope,target]=select.value.split('/');
        const opts=scope==='projects'?{scope:'project',cross_project:true}:scope==='here'?
          {thread_id:ctx.thread().id||null,project_id:ctx.projectId()||null}:
          {scope,...(target?{[{project:'project_id',conversation:'thread_id',capability:'capability_id'}[scope]]:target}:{})};
        go.disabled=true;result.replaceChildren(note('Searching the private index…'));
        try{
          const data=await request('knowledge_search',{...opts,query:term,...(entity?{entity}:{})});
          if(!data||!current(ticket))return;
          result.replaceChildren(note(data.matches.length?data.matches.length+' matches':'No matches in this scope.'));
          for(const m of data.matches) {
            const d=node('details','st-package');d.open=data.matches.length===1;
            d.append(node('summary',null,line(m.title,scopeName(m))),note(m.body),note('Source offset '+m.at_char));
            if(m.cosine==null)d.append(note('Text match only. Re-index with the selected embedding model for semantic matches.'));
            for(const c of m.citations)d.append(note(line(c.kind,c.title,c.source_id||c.id)));
            graph(d,m.edges);
            for(const name of m.entities.slice(0,8))d.append(action(name,()=>{query.value=name;void search(name,name);}));
            result.append(d);
          }
        }catch(e){result.replaceChildren(note(e.message));}
        finally{go.disabled=false;}
      };
      form.onsubmit=e=>{e.preventDefault();void search(query.value.trim());};
      panel.append(form,result);
    }
    async function load(status=''){
      const ticket=++sequence;
      message.textContent='Opening the private index…';area.replaceChildren(title,action('Close library',close),message);
      try{
        const data=await request('knowledge_library');
        if(!data||!current(ticket))return;
        library=data;
        message.textContent=status;
        if(!data.enabled)area.append(note('Memory is disabled. You can still delete indexed copies.'));
        else {
          area.append(note('Search reviewed sources locally. Nothing is indexed until you confirm a preview.'));
          find(area);
          area.append(button('New indexed note','st-button',()=>edit()),button('Index a source','st-button',indexSource));
        }
        area.append(note(line(data.entries.length+' indexed',data.encoder)));
        for(const item of data.entries)card(area,item);
      }catch(e){tell(e);}
    }
    close();
  };
})();
