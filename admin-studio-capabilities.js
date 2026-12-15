(()=>{
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  modules.capabilities=(ctx,panel,registry,{text,line,row,size,when,load})=>{
    const {api,node,button}=ctx;
    const note=node('p','st-muted');
    note.setAttribute('role','status');
    const warn=err=>{note.textContent=err?.message||'The registry could not be checked.';};
    function field(form,label,value='',tag='input') {
      const box=node('label','st-field',label),input=node(tag);
      input.value=value;input.required=true;input.autocomplete='off';
      box.append(input);form.append(box);
      return input;
    }
    const choice=(parent,value,title)=>{const o=node('option',null,title);o.value=value;parent.append(o);};
    function localAction(v,test,task) {
      if(!ctx.canRun()||ctx.files.length){
        warn({message:'Open an idle conversation and clear attachments before using a text adapter.'});
        return;
      }
      return ctx.run(task,{model_id:'studio-compute/profile/'+(test?v.test_profile:v.run_profile)+'/'+v.id,
        mode:'fixed_free',allow_paid:false,budget_usd:0});
    }
    const versions=registry?.versions||[];
    for(const v of versions){
      const {plan}=v;
      const card=node('details','st-package');
      const state=v.operational?'Ready to use':v.state==='enabled'?v.current?'Enabled · unavailable':'Test expired':v.state;
      card.append(node('summary',null,line(plan.id,plan.version,state)));
      card.append(text(line(plan.key,plan.license,v.worker_id,plan.permission)),
        text(line(v.installed===null?'Worker offline':v.installed?'Cached':'No cache receipt',v.tested_at?'Tested '+when(v.tested_at):'No passing test')),
        text('Version digest '+v.digest));
      if(v.test_evidence)card.append(text(line(v.test_evidence.inspected+' files inspected',v.test_evidence.tests_passed+' tests passed')));
      if(v.can_test)card.append(button('Test in Work','st-button',()=>localAction(v,true,'Verify '+plan.key+' '+plan.version)));
      if(v.can_enable||v.state==='enabled'){
        const enable=v.state!=='enabled';
        const check=node('div','st-compute-actions');check.hidden=true;
        const request=button(enable?'Enable':'Disable','st-text-button',()=>{check.hidden=false;request.hidden=true;});
        const change=button(enable?'Confirm activation':'Confirm deactivation','st-button',async()=>{
          change.disabled=true;
          try {
            await api('capability_change',{id:v.id,version:v.version,enable,confirm:true});
            await load(enable?'Capability enabled. ':'Capability disabled. ');
          }catch(err){warn(err);change.disabled=false;}
        });
        check.append(text(enable?'Allow this tested version in Work. Each invocation needs your approval.':
          'Stop new and queued invocations of this version.'),change,
          button('Cancel','st-text-button',()=>{check.hidden=true;request.hidden=false;}));
        card.append(request,check);
      }
      if(v.operational) {
        const form=node('form'),input=field(form,'Text for the offline adapter',ctx.draft,'textarea');
        input.maxLength=16000;
        const action=button('Review adapter job','st-button');action.type='submit';form.append(action);
        form.onsubmit=e=>{e.preventDefault();if(input.value.trim())localAction(v,false,input.value);};
        card.append(form);
      }
      const history=node('details');history.append(node('summary',null,'Version history'));
      for(const event of registry.events.filter(e=>e.capability_id===v.id))
        history.append(text(line(when(event.created_at),event.state)));
      card.append(history);
      panel.append(card);
    }
    const space=node('div','st-packages');
    panel.append(note,space);
    const title=(area,label)=>area.append(node('strong',null,label));

    function setup(item,info,box) {
      const form=node('form'),result=node('div');
      title(form,'Create an offline text adapter');
      form.append(text('Use a non-sensitive example. A worker will check the source, run the example twice in separate containers and record the result.'));
      const entry=field(form,item.source==='pypi'?'Python module and function':'CommonJS export',
        item.source==='pypi'?item.id.replaceAll('-','_')+':':'default');
      const sample=field(form,'Example input'),expected=field(form,'Expected text');
      entry.maxLength=160;sample.maxLength=500;expected.maxLength=500;
      const make=button('Review adapter','st-button');make.type='submit';
      form.append(make);
      form.oninput=()=>result.replaceChildren();
      form.onsubmit=async e=>{
        e.preventDefault();
        const body={source:item.source,id:item.id,version:info.version,entry:entry.value.trim(),sample:sample.value,expected:expected.value};
        make.disabled=true;result.replaceChildren(text('Checking the archive and advisories…'));
        try {
          const data=await api('capability_plan',body);
          if(!form.isConnected)return;
          result.replaceChildren(text(line(data.plan.key,data.plan.version,data.plan.license,size(data.plan.archive.max_bytes)+' maximum download')),
            text(data.steps.join(' → ')),text('Archive '+data.plan.archive.algorithm+' '+data.plan.archive.checksum));
          if(!data.workers.length){
            result.append(text('No local worker permits this package. Review the worker allowlist before staging it.'));
            return;
          }
          const worker=field(result,'Approved worker','','select');
          for(const id of data.workers)choice(worker,id,id);
          const label=node('label','st-toggle-row'),consent=node('input');consent.type='checkbox';
          label.append(consent,document.createTextNode(' I reviewed the license, source and this exact adapter.'));
          const stage=button('Save for testing','st-button',async()=>{
            if(!consent.checked)return;
            stage.disabled=true;
            try {
              await api('capability_stage',{...body,worker:worker.value,digest:data.digest,confirm:true,license_reviewed:true});
              await load('Saved for testing. Open the version to test it in Work. ');
            } catch(err){warn(err);stage.disabled=false;}
          });
          stage.disabled=true;consent.onchange=()=>{stage.disabled=!consent.checked;};
          result.append(label,stage);
        }catch(err){result.replaceChildren(text(err.message));}
        finally{make.disabled=false;}
      };
      box.append(form,result);
    }

    function candidate(item,results) {
      const card=node('details','st-package');
      card.append(node('summary',null,line(item.id,item.version||item.revision?.slice(0,9))));
      const source=node('a','st-text-button','View source');
      const allowed=/^https:\/\/(?:github\.com|www\.npmjs\.com|pypi\.org|huggingface\.co|registry\.modelcontextprotocol\.io)\//;
      if(allowed.test(item.link)){source.href=item.link;source.target='_blank';source.rel='noopener noreferrer';}
      const body=node('div');
      const inspect=button('Check compatibility','st-button',async()=>{
        inspect.disabled=true;body.replaceChildren(text('Reading public metadata…'));
        try {
          const data=await api('capability_inspect',{id:item.id,version:item.version,revision:item.revision,source:item.source});
          body.replaceChildren(text(line(data.license||'License unknown',data.runtime,data.revision||data.version)));
          if(data.documentation){
            const docs=node('details');docs.append(node('summary',null,'Source excerpt · unverified'),text(data.documentation));body.append(docs);
          }
          if(data.integration)body.append(text(data.integration));
          for(const w of data.weights||[])body.append(text(line(w.file,size(w.size),'SHA-256 '+w.sha256)));
          for(const s of data.blocked||[])body.append(text(s));
          if(data.alerts?.length)body.append(text(data.alerts.join(' · ')));
          if(data.state==='candidate')setup(item,data,body);
        }catch(err){body.replaceChildren(text(err.message));}
        finally{inspect.disabled=false;}
      });
      card.append(text(line(item.description,item.license||'License unverified')),source,inspect,body);
      results.append(card);
    }

    function search() {
      const form=node('form'),results=node('div');
      space.replaceChildren(form,results);
      form.append(text('Search public catalogues by name or topic. Only the search term goes to the selected sources. Listings and documentation are untrusted.'));
      const input=field(form,'Public search term');
      input.maxLength=75;
      const select=field(form,'Where to search','','select');select.required=false;
      for(const [value,label] of [['','All catalogues'],['github','GitHub'],['huggingface','Hugging Face'],['pypi','PyPI · exact name'],['npm','npm'],['mcp','MCP Registry']])
        choice(select,value,label);
      const submit=button('Search catalogues','st-button');submit.type='submit';
      form.append(submit,button('Close search','st-text-button',start));
      form.onsubmit=async e=>{
        e.preventDefault();submit.disabled=true;
        results.replaceChildren(text('Searching…'));
        try {
          const query=input.value.trim();
          const {results:found}=await api('capability_search',{query,...(select.value?{source:select.value}:{})});
          results.replaceChildren();
          for(const group of found) {
            title(results,line(group.source,group.status==='checked'?group.items.length+' found':group.status.replaceAll('_',' ')));
            for(const item of group.items)candidate(item,results);
          }
        }catch(err){results.replaceChildren(text(err.message));}
        finally{submit.disabled=false;}
      };
      input.focus();
    }
    function start(){space.replaceChildren(button('Discover capabilities','st-button',search));}
    start();
  };
})();
