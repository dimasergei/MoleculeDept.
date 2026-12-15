(() => {
  'use strict';
  const modules=window.PureStudioModules=window.PureStudioModules||{};
  modules.openapi=({node,button,body,field,select,toggle,formActions,perform,say,resetScroll,back,confirm})=>{
    const help=text=>node('p','st-form-help',text);
    const ref=({id,version})=>({id,version});
    const submit=(form,label)=>{
      const b=button(label,'st-button st-primary');
      b.type='submit';
      formActions(form,b);
    };
    const required=control=>{control.required=true;return control;};
    const start=(title,description)=>{
      const form=node('form','st-form st-openapi');
      form.autocomplete='off';
      say('');
      body.replaceChildren(node('h3',null,title),help(description),form);
      resetScroll();
      return form;
    };
    const proof=(form,spec)=>{
      const details=node('details','st-connection-oauth');
      details.append(node('summary',null,'Specification details'),help('OpenAPI '+spec.format+(spec.version?' · API '+spec.version:'')),
        node('pre','st-setup-code','SHA-256\n'+spec.sha256));
      form.append(details);
    };
    function discover(){
      const form=start('Import OpenAPI','Use a trusted OpenAPI 3 JSON specification. Studio imports one free GET operation at a time. Remove credentials and private examples first.');
      const base=required(field(form,'API base URL','base'));
      base.type='url';base.placeholder='https://api.example.com/v1';
      const mode=select(form,'Specification','source',[['file','Local JSON file'],['url','Public URL on this host'],['text','Paste JSON']],'file');
      const area=node('div');
      form.append(area);
      let source;
      mode.onchange=()=>{
        area.replaceChildren();
        if(mode.value==='url'){
          source=field(area,'Public documentation URL','source_url');
          source.type='url';source.placeholder='https://api.example.com/openapi.json';
          area.append(help('Discovery sends one public GET without credentials. Studio checks the same document again when testing.'));
        }else if(mode.value==='file'){
          source=field(area,'JSON file up to 1 MiB','file');
          source.type='file';source.accept='.json,application/json';
        }else source=field(area,'OpenAPI JSON up to 1 MiB','document','','textarea');
        source.required=true;
      };
      mode.onchange();
      submit(form,'Discover operations');
      form.onsubmit=async e=>{
        e.preventDefault();
        const payload={base:base.value.trim()};
        if(mode.value==='url')Object.assign(payload,{source_url:source.value.trim(),public_read:true});
        else if(mode.value==='text')payload.document=source.value;
        else {
          const file=source.files[0];
          if(!file||file.size>1048576)return say('Choose a JSON file up to 1 MiB.',true);
          try{payload.document=await file.text();}catch{return say('The file could not be read.',true);}
        }
        const data=await perform('openapi_discover',payload,'Operations discovered.');
        if(data?.operations?.length)review(data);
      };
    }
    function review(data){
      const form=start('Review a read operation',data.operations.length+' compatible · '+data.omitted+' omitted. Confirm the provider, permissions and cost in its official documentation.');
      proof(form,data);
      const chosen=select(form,'Operation','operation',data.operations.map((o,i)=>[String(i),'GET '+o.path]),'0');
      const options=node('div');
      form.append(options);
      let name,credential,fields,permission,cost;
      chosen.onchange=()=>{
        const op=data.operations[Number(chosen.value)];
        if(credential)credential.value='';
        options.replaceChildren(node('pre','st-setup-code','GET '+data.base+op.path));
        options.append(help('Inputs · '+(op.parameters.map(p=>p.name+' ('+p.in+', '+p.rule.type+(p.required?', required':'')+')').join(', ')||'None')));
        name=required(field(options,'Connection name','name'));name.maxLength=90;
        credential=null;
        if(op.auth!=='none'){
          credential=required(field(options,op.auth==='bearer'?'Bearer token':'X-API-Key','credential'));
          credential.type='password';credential.autocomplete='new-password';credential.minLength=8;credential.maxLength=4096;
          options.append(help('Studio encrypts this credential on the server. It will be used only for this operation.'));
        }else options.append(help('This operation uses public access.'));
        const list=node('fieldset','st-task-connections');list.append(node('legend',null,'Return fields to Work'));
        list.append(help('Choose up to 16 fields that every response includes. Test values stay private.'));
        fields=op.output.fields.map(f=>[f.name,toggle(list,f.name+' · '+f.type,false)]);
        options.append(list);
        permission=required(toggle(options,'I authorize this service and this exact read operation.',false));
        cost=required(toggle(options,'I verified that these requests are free and have no write effects.',false));
      };
      chosen.onchange();
      submit(form,'Save authorization');
      form.onsubmit=async e=>{
        e.preventDefault();
        const op=data.operations[Number(chosen.value)];
        const output_fields=fields.filter(([,c])=>c.checked).map(([k])=>k);
        if(!output_fields.length||output_fields.length>16)return say('Select 1 to 16 fields to return.',true);
        const payload={base:data.base,operation:op.name,proof:op.proof,auth:op.auth,name:name.value.trim(),
          output_fields,authorize:permission.checked,free_read:cost.checked};
        if(credential){payload.credential=credential.value;credential.value='';}
        const result=await perform('openapi_authorize',payload,'Authorization saved.');
        if(result?.connection)test(result.connection);
      };
    }
    function test(item){
      const op=item.openapi;
      const form=start('Test '+item.name,'This sends one sample request. A successful test verifies the chosen fields for seven days. Re-enable the operation after testing.');
      form.append(node('pre','st-setup-code','GET '+item.endpoint+op.path),
        help('Check '+op.output.fields.map(f=>f.name).join(', ')+'. Studio does not save sample values.'));
      proof(form,op);
      if(item.error)form.append(node('p','st-notice is-error',item.error));
      const entries=op.parameters.map(p=>{
        const label=p.name+' · '+p.rule.type+(p.required?'':' (optional)');
        const choices=p.rule.enum||(p.rule.type==='boolean'?[true,false]:null);
        const input=choices?select(form,label,p.name,[['','Choose a value'],...choices.map(x=>[String(x),String(x)])],''):field(form,label,p.name);
        if(!choices&&['integer','number'].includes(p.rule.type)){
          input.type='number';input.step=p.rule.type==='integer'?'1':'any';
          input.min=String(p.rule.minimum);input.max=String(p.rule.maximum);
        }
        if(!choices&&p.rule.type==='string'){input.minLength=p.rule.minLength;input.maxLength=p.rule.maxLength;}
        input.required=p.required;
        return [p,input];
      });
      const consent=required(toggle(form,'Send this sample GET to '+new URL(item.endpoint).hostname+' now.',false));
      submit(form,'Test operation');
      form.onsubmit=async e=>{
        e.preventDefault();
        const args=Object.fromEntries(entries.filter(([,input])=>input.value!=='').map(([p,input])=>[
          p.name,p.rule.type==='boolean'?input.value==='true':p.rule.type==='string'?input.value:Number(input.value)]));
        const response=await perform('openapi_test',{...ref(item),args,approve_read:consent.checked});
        if(!response?.connection)return;
        const next=response.connection;
        if(!next.openapi.tested){test(next);return;}
        const done=start('Test passed','The sample matched the reviewed fields. Enable the operation, then select it for Work. Every request still needs your approval.');
        done.append(node('pre','st-setup-code','GET '+item.endpoint+op.path),help('Verified until '+new Date(next.openapi.expires_at).toLocaleString()));
        submit(done,'Enable operation');
        done.onsubmit=event=>{event.preventDefault();void enable(next,true);};
      };
    }
    async function enable(item,enabled){
      if((await perform('openapi_enable',{...ref(item),enabled}))?.connection)back();
    }
    function controls(item,row){
      const op=item.openapi;
      row.copy.append(help('GET '+op.path+' · '+op.output.fields.map(f=>f.name).join(', ')));
      if(op.tested)row.copy.append(help('Test expires '+new Date(op.expires_at).toLocaleString()));
      row.actions.append(button('Test operation','st-text-button',()=>test(item)));
      if(op.tested)row.actions.append(button(op.enabled?'Disable operation':'Enable operation','st-button',()=>enable(item,!op.enabled)));
      row.actions.append(button('Disconnect','st-text-button',()=>confirm('Disconnect “'+item.name+'” and delete its saved access?',()=>
        perform('connection_delete',ref(item),'Disconnected.'),'Disconnect')));
      return row;
    }
    return {discover,controls};
  };
})();
