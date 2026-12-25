/* PURE admin experience: structural layout, not a theme-only override.
 * Preserves original element IDs, controls, handlers, and hidden-view semantics.
 */
(() => {
  'use strict';
  const el=(tag,cls,html)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(html!==undefined)node.innerHTML=html;return node;};
  const isOrders=Boolean(document.getElementById('orders-view'));
  const isHome=Boolean(document.getElementById('home-app'));
  const isMarketing=Boolean(document.getElementById('mk-app'));
  const isInventory=Boolean(document.getElementById('iv-app'));
  const isStudio=Boolean(document.getElementById('st-app'));
  const isMobileMenu=document.body.dataset.mobilePage==='menu';
  if(!isHome&&!isOrders&&!isMarketing&&!isInventory&&!isStudio&&!isMobileMenu)return;

  function authLayout(){
    const login=document.getElementById(isOrders?'login-view':'mk-login');
    if(!login||login.dataset.apEnhanced)return;
    login.dataset.apEnhanced='true';
    login.classList.add('ap-auth-layout');
    const contents=el('div','ap-auth-content');
    while(login.firstChild)contents.append(login.firstChild);
    const left=el('aside','ap-auth-visual');
    left.setAttribute('aria-label','PURE secure business workspace');
    const logo=el('div','ap-auth-symbol');
    const img=document.createElement('img');
    img.src='/favicon-pure-96.png?v=20261117b';
    img.alt='';
    img.width=76;
    img.height=76;
    logo.append(img);
    const title=el('div','ap-auth-message');
    title.append(el('div','ap-auth-overline','PRIVATE WORKSPACE'));
    title.append(el('h2','ap-auth-hero-title','One focused place<br>to run what matters.'));
    title.append(el('p','ap-auth-hero-copy','Your account, your workspace. Keep daily operations organized in one place.'));
    const bottom=el('div','ap-auth-bottom');
    bottom.append(el('span','ap-auth-bottom-brand pure-wordmark','PURE'));
    bottom.append(el('span','ap-auth-bottom-status','PRIVATE WORKSPACE'));
    left.append(logo,title,bottom);
    const main=el('div','ap-auth-form-panel');
    main.append(el('div','ap-auth-form-eyebrow','PURE / ADMINISTRATION'));
    main.append(contents);
    login.append(left,main);
  }

  function teamManagement(root,navigation,{compact=false}={}){
    let dialog=null,sequence=0,openedBy='',trigger=null;
    function close(restoreFocus=true){
      sequence++;
      const previous=dialog;dialog=null;
      if(previous){
        for(const field of previous.querySelectorAll('input[type="password"]'))field.value='';
        if(previous.open)previous.close();
        previous.remove();
      }
      root.inert=false;
      delete document.documentElement.dataset.teamDialogOpen;
      if(restoreFocus&&window.PureAdminAuth?.canManageTeam){
        if(isStudio&&window.PureStudioNavigation)window.PureStudioNavigation.open();
        else if(window.matchMedia?.('(max-width: 840px)').matches)navigation.open();
        trigger?.focus();
      }
      openedBy='';trigger=null;
    }
    async function open(source){
      const auth=window.PureAdminAuth;
      if(!auth?.canManageTeam||(compact&&auth.role!=='ADMIN'))return;
      if(dialog?.open){dialog.querySelector('input')?.focus();return;}
      trigger=source;openedBy=auth.username;
      if(isStudio&&window.PureStudioNavigation)window.PureStudioNavigation.close();else navigation.close();
      const box=el('dialog','ap-team-dialog');dialog=box;
      box.setAttribute('aria-labelledby','ap-team-title');box.setAttribute('aria-describedby','ap-team-description');
      const header=el('header','ap-team-dialog-header'),heading=el('div');
      heading.append(el('p','ap-team-eyebrow','ADMIN CONTROLS'));
      const title=el('h2',null,compact?'Switch account':'Team management');title.id='ap-team-title';heading.append(title);
      const dismiss=el('button','ap-team-close','Close');dismiss.type='button';dismiss.setAttribute('aria-label','Close team management');
      dismiss.onclick=()=>close();header.append(heading,dismiss);
      const content=el('div','ap-team-dialog-content');
      const description=el('p','ap-team-description','Manage account details and open a team member’s workspace.');description.id='ap-team-description';
      const message=el('p','ap-team-status');message.setAttribute('role','status');message.setAttribute('aria-live','polite');message.hidden=true;
      const reload=el('button','ap-team-text-button','Reload account');reload.type='button';reload.hidden=true;
      function field(parent,labelText,name,type='text'){
        const label=el('label','ap-team-field'),caption=el('span');caption.textContent=labelText;
        const input=el('input');input.name=name;input.type=type;input.required=true;input.autocomplete='off';
        label.append(caption,input);parent.append(label);return input;
      }
      const accountLabel=el('label','ap-team-field'),picker=el('select');picker.name='team_account';
      accountLabel.append(el('span',null,'Team account'),picker);
      const access=el('div','ap-team-access');access.append(el('span','ap-team-role','TEAM'),el('span',null,'Orders and Inventory'));
      const profile=el('form','ap-team-form');profile.setAttribute('aria-label','Team login details');profile.append(el('h3',null,'Login details'));
      const username=field(profile,'Username','team_username');username.maxLength=32;username.autocapitalize='none';username.spellcheck=false;username.pattern='[A-Za-z0-9][A-Za-z0-9._-]{2,31}';
      const email=field(profile,'Recovery email','team_email','email');email.maxLength=254;
      const saveProfile=el('button','ap-team-primary','Save login details');saveProfile.type='submit';profile.append(saveProfile);
      const passwordSection=el('details','ap-team-password'),passwordSummary=el('summary',null,'Set a new password');passwordSection.append(passwordSummary);
      const passwordForm=el('form','ap-team-form');passwordForm.setAttribute('aria-label','Set team password');
      const passwordFields=el('div','ap-team-password-fields');
      const password=field(passwordFields,'New password','team_password','password'),confirmation=field(passwordFields,'Confirm new password','team_password_confirmation','password');
      for(const input of [password,confirmation]){input.autocomplete='new-password';input.maxLength=256;}
      const savePassword=el('button','ap-team-primary','Save password');savePassword.type='submit';
      passwordForm.append(passwordFields,el('p','ap-team-hint','Use 12–128 characters. The current password is never shown.'),savePassword);passwordSection.append(passwordForm);
      const view=el('section','ap-team-open-section');view.append(el('p',null,'Open Orders and Inventory with this member’s access.'));
      const viewButton=el('button','ap-team-secondary','Open TEAM account');viewButton.type='button';view.append(viewButton);
      if(compact){
        const manage=el('details','ap-team-manage');manage.append(el('summary',null,'Manage this account'),profile,passwordSection);
        content.append(description,accountLabel,access,message,reload,view,manage);
      }else content.append(description,accountLabel,access,message,reload,profile,passwordSection,view);
      box.append(header,content);document.body.append(box);
      root.inert=true;document.documentElement.dataset.teamDialogOpen='true';box.showModal();dismiss.focus();
      let accounts=[],selectedId='',busy=false;
      const selected=()=>accounts.find(account=>account.id===selectedId);
      const alive=ticket=>dialog===box&&sequence===ticket&&window.PureAdminAuth?.canManageTeam&&window.PureAdminAuth.username===openedBy;
      function notify(text,error=false){message.textContent=text;message.hidden=!text;message.classList.toggle('is-error',error);}
      function setBusy(value){
        busy=value;box.setAttribute('aria-busy',String(value));
        picker.disabled=value||!accounts.length;
        for(const control of content.querySelectorAll('input,button'))control.disabled=value||(!selected()&&control!==reload);
        viewButton.disabled=value||!selected()?.active;
      }
      function populate(id=selectedId){
        selectedId=accounts.some(account=>account.id===id)?id:accounts[0]?.id||'';
        picker.replaceChildren();
        for(const account of accounts){const option=el('option');option.value=account.id;option.textContent=account.username+(account.active?'':' · Inactive');picker.append(option);}
        picker.value=selectedId;
        if(compact)viewButton.textContent=selected()?'Switch to '+selected().username:'Switch account';
        username.value=selected()?.username||'';email.value=selected()?.email||'';
        password.value=confirmation.value='';passwordSection.open=false;setBusy(false);
      }
      async function load(){
        const ticket=++sequence;setBusy(true);notify('Loading team accounts…');reload.hidden=true;
        try{
          const result=await auth.teamAccounts();if(!alive(ticket))return;
          accounts=result.accounts.filter(account=>account&&account.role==='TEAM'&&typeof account.id==='string'&&typeof account.username==='string'&&typeof account.email==='string'&&Number.isSafeInteger(account.version));
          populate();notify(accounts.length?'':'There are no team accounts to manage.');
        }catch(error){if(alive(ticket)){notify(error.message,true);reload.hidden=false;}}
        finally{if(alive(ticket))setBusy(false);}
      }
      function accept(account){
        if(!account||account.id!==selectedId||account.role!=='TEAM'||!Number.isSafeInteger(account.version))throw Error('The account response could not be read. Reload it before saving again.');
        accounts=accounts.map(item=>item.id===account.id?account:item);populate(account.id);reload.hidden=true;
      }
      async function save(changes,success){
        if(busy||!selected())return;
        const ticket=sequence;setBusy(true);notify('');reload.hidden=true;
        try{
          const result=await auth.updateTeamAccount({account_id:selectedId,version:selected().version,...changes});
          if(!alive(ticket))return;accept(result.account);notify(success);
        }catch(error){if(alive(ticket)){notify(error.message,true);reload.hidden=error.status!==409;}}
        finally{if(alive(ticket))setBusy(false);}
      }
      picker.onchange=()=>{populate(picker.value);notify('');reload.hidden=true;};
      reload.onclick=load;
      profile.onsubmit=event=>{event.preventDefault();username.value=username.value.trim().toLowerCase();email.value=email.value.trim();if(!profile.reportValidity())return;void save({username:username.value,email:email.value},'Login details saved.');};
      passwordForm.onsubmit=event=>{
        event.preventDefault();if(busy)return;
        const value=password.value,confirmed=confirmation.value;password.value=confirmation.value='';
        if(value!==confirmed){notify('The passwords do not match. Enter the same password in both fields.',true);password.focus();return;}
        if([...value].length<12||[...value].length>128){notify('Use a password with 12 to 128 characters.',true);password.focus();return;}
        void save({password:value},'Password saved. The team member can sign in with the new password.');
      };
      viewButton.onclick=async()=>{
        const account=selected();if(busy||!account?.active)return;
        if(username.value.trim().toLowerCase()!==account.username||email.value.trim()!==account.email||password.value||confirmation.value){notify('Save or clear your changes before opening this account.',true);return;}
        const ticket=sequence;setBusy(true);notify('Opening TEAM account…');
        try{await auth.openTeamAccount(account.id);if(dialog===box)close(false);}
        catch(error){if(alive(ticket))notify(error.message,true);}
        finally{if(alive(ticket))setBusy(false);}
      };
      box.addEventListener('cancel',event=>{event.preventDefault();close();});
      box.addEventListener('close',()=>{if(dialog===box)close(false);});
      box.addEventListener('keydown',event=>{
        if(event.key!=='Tab')return;
        const controls=[...box.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary')].filter(node=>!node.closest('[hidden]')&&(node.tagName==='SUMMARY'||!node.closest('details:not([open])'))&&node.getClientRects().length);
        const first=controls[0],last=controls.at(-1);
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
      });
      await load();
    }
    window.addEventListener('pure-admin-auth-change',()=>{
      const auth=window.PureAdminAuth;
      if(dialog&&(!auth?.canManageTeam||auth.username!==openedBy))close(false);
    });
    return {open,close};
  }

  function teamViewBanner(body,top){
    const banner=el('section','ap-team-view');banner.setAttribute('aria-label','Team account view');banner.hidden=true;
    const copy=el('div','ap-team-view-copy'),title=el('strong'),status=el('p','ap-team-view-status');
    copy.append(el('span','ap-team-eyebrow','TEAM VIEW'),title);
    const back=el('button','ap-team-secondary','Return to ADMIN');back.type='button';
    status.setAttribute('role','status');status.hidden=true;banner.append(copy,back,status);top.after(banner);
    function render(){
      const auth=window.PureAdminAuth;banner.hidden=!auth?.authenticated||!auth.impersonating;
      title.textContent=auth?.impersonating?'Viewing as '+auth.impersonating.username:'';
      if(banner.hidden){status.hidden=true;status.textContent='';}
    }
    back.onclick=async()=>{
      if(!window.PureAdminAuth?.impersonating||back.disabled)return;
      back.disabled=true;status.hidden=true;
      try{await window.PureAdminAuth.returnToAdmin();}
      catch(error){status.textContent=error.message;status.hidden=false;}
      finally{back.disabled=false;}
    };
    window.addEventListener('pure-admin-auth-change',render);render();
  }

  function mobileAccountPanel(){
    const root=document.querySelector('.pm-page'),trigger=document.getElementById('pm-account-open');
    if(!root||!trigger||trigger.dataset.accountReady)return;
    trigger.dataset.accountReady='true';
    const manager=teamManagement(root,{open(){},close(){}},{compact:true});
    const hint=document.getElementById('pm-account-hint'),chevron=trigger.querySelector('.pm-chevron');
    let returning=false;
    function render(){
      const auth=window.PureAdminAuth,view=auth?.impersonating;
      const canOpen=auth?.authenticated&&((auth.role==='ADMIN'&&auth.canManageTeam)||Boolean(view));
      trigger.disabled=!canOpen||returning;
      trigger.setAttribute('aria-label',view?'Return to '+view.admin_username+' administrator account':canOpen?'Switch or manage accounts. Signed in as '+auth.username+' administrator':(auth?.username||'Your')+' team account');
      if(view)trigger.removeAttribute('aria-haspopup');else trigger.setAttribute('aria-haspopup','dialog');
      if(hint){hint.hidden=!canOpen;hint.textContent=view?'Team view · Return to administrator':'Switch or manage accounts';}
      if(chevron)chevron.hidden=!canOpen;
    }
    trigger.onclick=async()=>{
      const auth=window.PureAdminAuth;if(!auth?.authenticated||returning)return;
      if(!auth.impersonating){if(auth.role==='ADMIN'&&auth.canManageTeam)await manager.open(trigger);return;}
      returning=true;render();
      const notice=document.getElementById('pm-notice');
      try{await auth.returnToAdmin();if(notice){notice.textContent='';notice.hidden=true;}}
      catch(error){if(notice){notice.textContent=error.message||'Could not return to your administrator account. Try again.';notice.hidden=false;}}
      finally{returning=false;render();}
    };
    teamViewBanner(root,root.querySelector('.pm-head'));
    window.addEventListener('pure-admin-auth-change',render);render();
  }

  function accountPanel(sidebar,root,navigation){
    const panel=el('details','ap-account');
    panel.setAttribute('aria-label','Signed-in account');
    const identity=el('summary','ap-account-identity');
    const name=el('span','ap-account-name');
    const role=el('span','ap-account-role');
    const actions=el('div','ap-account-actions');actions.id=root.id+'-account-actions';actions.hidden=true;
    identity.setAttribute('aria-controls',actions.id);
    identity.setAttribute('aria-expanded','false');
    const reset=el('button','ap-account-reset','Reset password');
    reset.type='button';
    const manage=el('button','ap-account-manage','Team management');manage.type='button';manage.hidden=true;
    const manager=teamManagement(root,navigation);manage.onclick=()=>void manager.open(identity);
    const status=el('p','ap-account-status');
    status.setAttribute('role','status');status.hidden=true;
    identity.append(name,role);actions.append(reset,manage,status);panel.append(identity,actions);
    let identityKey='',generation=0;
    function syncDisclosure(){actions.hidden=!panel.open;identity.setAttribute('aria-expanded',String(panel.open));}
    panel.addEventListener('toggle',syncDisclosure);
    const nav=sidebar.querySelector('.admin-nav');
    if(nav)nav.after(panel);else sidebar.append(panel);
    function render(){
      const auth=window.PureAdminAuth;
      const nextIdentity=auth?.authenticated?[auth.username,auth.role,auth.impersonating?.account_id||''].join('\n'):'';
      if(nextIdentity!==identityKey){identityKey=nextIdentity;generation++;panel.open=false;syncDisclosure();status.hidden=true;status.textContent='';reset.disabled=false;}
      panel.hidden=!auth?.authenticated;
      name.textContent=auth?.username||'';
      role.textContent=auth?.role||'';
      identity.setAttribute('aria-label',auth?.authenticated?(isStudio?'':'Settings, ')+auth.username+' '+auth.role+' account options':'Account options');
      manage.hidden=!auth?.canManageTeam;
      // Home and the pages below it are for the owner. Re-evaluate injected and existing links
      // after every sign-in, sign-out, and effective-role/account transition.
      for(const home of sidebar.querySelectorAll('[data-admin-workspace="home"],[data-admin-owner]')){
        home.hidden=!auth?.authenticated||auth.role!=='ADMIN'||(typeof auth.canAccess==='function'&&!auth.canAccess('home'));
      }
      for(const label of document.querySelectorAll('.admin-brand-label,.ap-top-admin-label'))label.textContent=auth?.role||'Admin';
      const footer=sidebar.querySelector('.ap-sidebar-footer span:last-child');
      if(footer)footer.textContent=auth?.role==='TEAM'?'PRIVATE TEAM ACCESS':'PRIVATE ADMIN ACCESS';
      if(!auth?.authenticated){status.hidden=true;status.textContent='';}
    }
    reset.addEventListener('click',async()=>{
      const auth=window.PureAdminAuth;if(!auth?.authenticated)return;
      const ticket=generation;
      reset.disabled=true;status.hidden=true;
      try{
        const result=await auth.requestSetup(auth.username,isHome?'home':isStudio?'studio':isInventory?'inventory':isMarketing?'marketing':'orders');
        if(ticket!==generation)return;
        status.textContent=result.message||'A password link has been sent to your registered email.';
      }catch(error){if(ticket===generation)status.textContent=error.message;}
      finally{if(ticket===generation){reset.disabled=false;status.hidden=false;}}
    });
    window.addEventListener('pure-admin-auth-change',render);
    render();
  }

  function mobileNav(root, sidebar, body, toggle){
    const backdrop=el('button','ap-nav-backdrop');
    backdrop.type='button';
    backdrop.setAttribute('aria-label','Close admin navigation');
    root.append(backdrop);
    const mobile=window.matchMedia?.('(max-width: 840px)');
    const dismiss=el('button','ap-nav-dismiss','Close');
    dismiss.type='button';
    sidebar.prepend(dismiss);
    if(!sidebar.id)sidebar.id=isOrders?'orders-navigation':root.id+'-navigation';
    toggle.setAttribute('aria-controls',sidebar.id);
    backdrop.tabIndex=-1;
    const preference='pure-studio-admin-nav';
    let desktopCollapsed=isStudio;
    if(isStudio){try{const saved=localStorage.getItem(preference);if(saved==='open'||saved==='closed')desktopCollapsed=saved==='closed';}catch{}}

    function setOpen(requested, returnFocus=false){
      const narrow=Boolean(mobile?.matches),open=Boolean(requested);
      if(!narrow&&isStudio)desktopCollapsed=!open;
      root.classList.toggle('ap-navigation-open',narrow&&open);
      root.classList.toggle('ap-navigation-collapsed',!narrow&&isStudio&&desktopCollapsed);
      const visible=narrow?open:!isStudio||!desktopCollapsed;
      toggle.setAttribute('aria-expanded',String(visible));
      toggle.setAttribute('aria-label',visible?'Close admin navigation':'Open admin navigation');
      sidebar.inert=!visible;
      body.inert=narrow&&open;
      if(narrow&&open)dismiss.focus();
      else if(returnFocus)toggle.focus();
    }
    toggle.onclick=()=>{
      setOpen(mobile?.matches?true:desktopCollapsed);
      if(isStudio&&!mobile?.matches){try{localStorage.setItem(preference,desktopCollapsed?'closed':'open');}catch{}}
    };
    backdrop.onclick=dismiss.onclick=()=>{setOpen(false,true);if(isStudio&&!mobile?.matches){try{localStorage.setItem(preference,'closed');}catch{}}};
    sidebar.addEventListener('click',event=>{
      if(event.target.closest('.admin-nav-link, .admin-utilities button'))setOpen(false,true);
    });
    sidebar.addEventListener('keydown',event=>{
      const visible=mobile?.matches?root.classList.contains('ap-navigation-open'):isStudio&&!desktopCollapsed;
      if(!visible)return;
      if(event.key==='Escape'){
        event.preventDefault();
        setOpen(false,true);
        if(isStudio&&!mobile?.matches){try{localStorage.setItem(preference,'closed');}catch{}}
      }else if(event.key==='Tab'&&mobile?.matches){
        const controls=[...sidebar.querySelectorAll('button:not(:disabled),a[href],summary')].filter(node=>!node.closest('[hidden]')&&node.getClientRects().length);
        const first=controls[0],last=controls[controls.length-1];
        if(event.shiftKey && document.activeElement===first){event.preventDefault();last?.focus();}
        if(!event.shiftKey && document.activeElement===last){event.preventDefault();first?.focus();}
      }
    });
    window.addEventListener('pure-admin-auth-change',event=>{if(!event.detail?.authenticated&&mobile?.matches)setOpen(false);});
    mobile?.addEventListener('change',()=>setOpen(mobile.matches?false:!desktopCollapsed));
    setOpen(mobile?.matches?false:!desktopCollapsed);
    return {open:()=>setOpen(true),close:(returnFocus=false)=>setOpen(false,returnFocus)};
  }

  function appearanceControls(sidebar){
    const section=el('section','ap-appearance');section.setAttribute('aria-label','Dashboard appearance');
    section.append(el('span','ap-appearance-label','Appearance'));
    const group=el('div','ap-theme-switch');group.setAttribute('role','group');group.setAttribute('aria-label','Color theme');
    const sun='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></svg>';
    const moon='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 14.1A8.7 8.7 0 0 1 9.9 3.5a8.8 8.8 0 1 0 10.6 10.6Z"/></svg>';
    for(const [value,label,icon] of [['light','Light',sun],['dark','Dark',moon]]){
      const control=el('button','ap-theme-option',icon);control.type='button';control.dataset.adminThemeOption=value;
      control.append(el('span','',label));control.onclick=()=>window.PureAdminTheme?.set(value);group.append(control);
    }
    section.append(group);
    const utilities=sidebar.querySelector('.ap-sidebar-tools');
    if(utilities)utilities.before(section);else sidebar.append(section);
    function render(){const theme=window.PureAdminTheme?.get()||document.documentElement.dataset.adminTheme||'light';for(const control of group.children)control.setAttribute('aria-pressed',String(control.dataset.adminThemeOption===theme));}
    window.addEventListener('pure-admin-theme-change',render);render();
  }

  function workspaceLayout(){
    const root=document.getElementById(isHome?'home-app':isOrders?'orders-view':isMarketing?'mk-app':isStudio?'st-app':'iv-app');
    if(root.dataset.apEnhanced)return;
    root.dataset.apEnhanced='true';
    root.classList.add('ap-workspace',isHome?'ap-workspace-home':isOrders?'ap-workspace-orders':isMarketing?'ap-workspace-marketing':isStudio?'ap-workspace-studio':'ap-workspace-inventory');
    const sidebar=root.querySelector(':scope > .admin-brandbar');
    if(!sidebar)return;
    const workspaceNav=sidebar.querySelector('.admin-nav');
    if(workspaceNav&&!workspaceNav.querySelector('[data-admin-workspace="home"]')){
      const home=el('a','admin-nav-link','Home');
      home.href='/admin-home.html';home.dataset.adminWorkspace='home';home.dataset.apIcon='home';
      home.hidden=true;
      if(isHome)home.setAttribute('aria-current','page');
      workspaceNav.prepend(home);
    }
    if(!isStudio && workspaceNav){
      const inventory=workspaceNav.querySelector('[data-admin-workspace="inventory"]');
      const marketing=workspaceNav.querySelector('[data-admin-workspace="marketing"]');
      if(inventory && marketing)marketing.before(inventory);
      for(const [text,href,icon] of [['Messages','/admin-operations.html','messages'],['Lab accounts','/admin-lab-accounts.html','accounts'],['Partners','/admin-partners.html','partners'],['Card payments','/admin-gateways.html','card']]){
        const link=el('a','admin-nav-link',text);
        link.href=href;link.dataset.apIcon=icon;link.dataset.adminOwner='';link.hidden=true;
        workspaceNav.append(link);
      }
      // One order on every admin page. admin-nav.js uses the same one.
      const links=[...workspaceNav.querySelectorAll('.admin-nav-link')];
      for(const text of ['Home','Orders','Messages','Lab accounts','Partners','Inventory','Marketing','Card payments','Studio']){
        const link=links.find(node=>node.textContent.trim()===text);
        if(link)workspaceNav.append(link);
      }
      const name=sidebar.querySelector('.admin-brand-name');
      if(name){name.classList.remove('pure-wordmark');name.textContent='Pure';}
    }
    const prebuilt=isInventory||isStudio;
    const body=prebuilt?root.querySelector('.ap-workspace-body'):el('div','ap-workspace-body');
    if(!prebuilt){
      for(const node of [...root.children]){
        if(node!==sidebar)body.append(node);
      }
      sidebar.classList.add('ap-workspace-sidebar');
      sidebar.setAttribute('aria-label','PURE administration navigation');
      root.append(sidebar,body);
      const originalNav=sidebar.querySelector('.admin-nav');
      if(originalNav){
        originalNav.before(el('p','ap-sidebar-eyebrow','WORKSPACE'));
        originalNav.classList.add('ap-primary-nav');
        for(const link of originalNav.querySelectorAll('.admin-nav-link')){
          if(link.textContent.trim()==='Orders')link.dataset.apIcon='orders';
          if(link.textContent.trim()==='Marketing')link.dataset.apIcon='marketing';
        }
      }
      sidebar.querySelector('.admin-header-left')?.classList.add('ap-sidebar-brand');
      const utilities=sidebar.querySelector('.admin-utilities');
      if(utilities){
        utilities.classList.add('ap-sidebar-tools');
        sidebar.append(utilities);
      }
      sidebar.append(el('div','ap-sidebar-footer','<span class="ap-status-dot" aria-hidden="true"></span><span>PRIVATE ADMIN ACCESS</span>'));
    }
    if(isOrders){
      // The queue already supplies the visible Refresh action. Keep this legacy
      // action node and its existing handler out of navigation and the tab order.
      const refresh=sidebar.querySelector('#refresh-button');
      if(refresh){const legacy=el('div','ap-legacy-actions');legacy.hidden=true;legacy.append(refresh);body.append(legacy);}
      sidebar.querySelector('.admin-utilities > a[href="/"]')?.remove();
    }
    // Preserve existing handlers and links while giving icon utilities one readable row each.
    for(const control of sidebar.querySelectorAll('.admin-utilities > button,.admin-utilities > a')){
      if(/logout/.test(control.id)){
        control.classList.add('ap-logout');
        const icon=control.querySelector('svg')||el('span');
        if(!icon.matches('svg'))icon.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17l5-5-5-5M15 12H3M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/></svg>';
        const label=el('span','ap-sidebar-tool-label','Log out');control.replaceChildren(icon,label);
        control.setAttribute('aria-label','Log out');
      }
      if(!control.textContent.trim()){
        const label=el('span','ap-sidebar-tool-label');label.textContent=control.getAttribute('aria-label')||control.title||'';
        control.append(label);
      }
    }
    const top=el('div','ap-workspace-topbar');
    const context=el('div','ap-workspace-context');
    const logo=isStudio?el('span','ap-top-wordmark pure-wordmark','PURE'):el('span','ap-top-wordmark','Pure');
    context.append(logo,el('span','ap-top-admin-label','Admin'));
    const site=el('a','ap-workspace-store-link','Storefront');
    site.href='/';
    site.setAttribute('aria-label','Open PURE storefront');
    const toggle=el('button','ap-sidebar-toggle');
    toggle.type='button';
    toggle.setAttribute('aria-label','Open admin navigation');
    const icon=el('span','orders-menu-icon');
    icon.setAttribute('aria-hidden','true');
    toggle.append(icon);
    top.append(toggle,context,site);
    body.prepend(top);
    const navigation=mobileNav(root,sidebar,body,toggle);
    if(isStudio){const slot=root.querySelector('#st-admin-toggle-slot');if(slot){slot.append(toggle);top.hidden=true;}}
    accountPanel(sidebar,root,navigation);
    appearanceControls(sidebar);
    if(!isStudio){
      // Keep authenticated workspace actions and their original event handlers together.
      const identity=sidebar.querySelector('.ap-account-identity');
      const settings=el('span','ap-settings-label','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="M10 2h4l.6 2.8 1.8 1.1 2.8-.9 2 3.5-2.1 2v3l2.1 2-2 3.5-2.8-.9-1.8 1.1L14 22h-4l-.6-2.8-1.8-1.1-2.8.9-2-3.5 2.1-2v-3l-2.1-2 2-3.5 2.8.9 1.8-1.1z"/><circle cx="12" cy="12" r="3.3"/></svg>Settings');
      identity.prepend(settings);
      const actions=sidebar.querySelector('.ap-account-actions');
      actions.append(...sidebar.querySelectorAll('.ap-appearance,.ap-sidebar-tools'));
    }
    teamViewBanner(body,top);
    const pageHead=body.querySelector(isHome?'.home-title':isOrders?'.admin-section-heading':isMarketing?'.mk-title':isStudio?'.st-title':'.iv-title');
    if(pageHead){
      pageHead.classList.add('ap-page-intro');
    }
    if(isOrders)ordersWorkarea(body);
    if(isMarketing)marketingWorkarea(body);
  }
  function ordersWorkarea(body){
    const section=body.querySelector('#admin-orders-section');
    const hub=section?.querySelector('#fulfillment-hub');
    if(!hub)return;
    const surface=el('section','ap-orders-console');
    surface.setAttribute('aria-label','Order queue');
    section.insertBefore(surface,hub);
    surface.append(hub);
    section.classList.add('ap-orders-section');
  }
  function marketingWorkarea(body){
    const nav=body.querySelector('.mk-section-picker');
    if(!nav)return;
    const panels=[...body.querySelectorAll(':scope > .mk-panel')];
    const area=el('section','ap-marketing-workarea');
    area.setAttribute('aria-label','Marketing workspace tools');
    nav.before(area);
    area.append(nav);
    const content=el('div','ap-marketing-panel-container');
    area.append(content);
    for(const p of panels)content.append(p);
    const score=body.querySelector('.mk-metrics');
    if(score){
      score.classList.add('ap-marketing-overview');
      const names=['Tracked profiles','Outreach recorded','Responses recorded','Need attention'];
      for(const [i,card] of [...score.children].entries()){
        card.classList.add('ap-metric');
        card.dataset.apMetric=String(i+1).padStart(2,'0');
        const hint=card.querySelector('small');
        if(hint)hint.textContent=names[i]||hint.textContent;
      }
    }
  }
  function init(){
    if(isMobileMenu){mobileAccountPanel();return;}
    if(!isInventory&&!isStudio)authLayout();
    workspaceLayout();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})();
