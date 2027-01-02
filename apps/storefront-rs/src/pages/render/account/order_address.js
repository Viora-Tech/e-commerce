(function(){
// "Change address" on the account order page the Rust storefront draws: React's
// `SelfServiceAction` (components/account/self-service-action.tsx, kind "address") without React.
// The block's button opens the account's address form (`AddressForm` with `onSave`, drawn by Rust)
// in place; the answer comes from `/theme-actions/order-address` (`shopperAddressAction`), which
// checks every rule again and sends errors back per field.
var D=__DATA__,d=document,help=d.querySelector('[aria-labelledby="order-help"]');if(!help)return;
var li=[].find.call(help.querySelectorAll('li'),function(x){var h=x.querySelector('h3');return h&&h.textContent==='Change address'});if(!li)return;
var btn=li.querySelector(':scope > button');if(!btn||btn.disabled)return;
__FORM__
btn.addEventListener('click',open);

function open(){
  var wrap=d.createElement('div');wrap.className='contents';wrap.innerHTML=D.form;
  btn.replaceWith(wrap);
  var form=wrap.querySelector('form'),F=addressForm(form,D.states,D.check,D.search,D.alert,D.pending),busy=false,
    pre=form.getAttribute('aria-labelledby').replace(/-title$/,'');
  function val(f){var el=d.getElementById(pre+'-'+f);return el?el.value:''}
  F.cancel.addEventListener('click',function(){F.close(false);wrap.replaceWith(btn);btn.focus()});
  form.addEventListener('submit',function(e){
    e.preventDefault();if(busy||!F.check())return;
    F.clear();busy=true;F.pending(true);
    var body='number='+D.number;
    [['name','name'],['phone','phone'],['line1','line1'],['line2','line2'],['city','city'],['pincode','pincode']].forEach(function(k){body+='&'+k[0]+'='+encodeURIComponent(val(k[1]))});
    body+='&stateCode='+encodeURIComponent(F.sel.value);
    fetch('/theme-actions/order-address',{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:body,credentials:'same-origin'})
      .then(function(r){return r.ok?r.json():null}).catch(function(){return null})
      .then(function(r){
        busy=false;
        if(!r||!r.ok){F.pending(false);F.show(r&&r.errors&&Object.keys(r.errors).length?r.errors:{form:D.generic});return}
        F.close(false);
        wrap.innerHTML='<p class="text-[0.875rem] font-medium leading-snug text-ck-success" role="status">Your delivery address is updated.</p>';
        // React refreshes the page's data; here the page loads again to show the new address.
        setTimeout(function(){location.reload()},1500);
      });
  });
}
})();
