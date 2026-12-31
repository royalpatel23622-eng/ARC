'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import s from '../essential/desk.module.css';
type Member={id:string;email:string;state:string;until:string|null};

async function request(body:object){
  const response=await fetch('/api/customers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok)throw Error(data.error);
  return data;
}

export default function Customers(){
  const [members,setMembers]=useState<Member[]>([]);
  const [link,setLink]=useState('');
  const [message,notify]=useState('');
  const [busy,setBusy]=useState(false);
  async function run(body?:object){
    setBusy(true);notify('');setLink('');
    let ok=false;
    try{
      if(body){
        const data=await request(body);
        if(data.link)setLink(data.link);
        else notify('₹199 verified and one month credited.');
      }
      setMembers((await request({action:'list'})).members);
      ok=true;
    }catch(e){notify(e instanceof Error?e.message:'Service unavailable')}
    finally{setBusy(false)}
    return ok;
  }
  useEffect(()=>{void Promise.resolve().then(()=>run())},[]);
  return <main className={s.wrap}>
    <header className={s.bar}><span className={s.tag}>ARC / Owner</span><Link href="/">Back to ARC</Link></header>
    <section className={s.hero}><h1>Essential customers</h1><p>One private link per customer. Share it directly with the intended recipient. The 48 hours start at setup.</p>
      <form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;void run({action:'invite',email:new FormData(form).get('email')}).then(ok=>{if(ok)form.reset()})}}>
        <label>Customer email<input type="email" name="email" required placeholder="name@example.com"/></label>
        <button className={s.primary} disabled={busy}>Create invitation</button>
      </form>
      {link&&<div className={s.fields}><label>One use · expires in 24 hours<input readOnly value={link} onFocus={e=>e.target.select()}/></label>
        <button onClick={()=>navigator.clipboard.writeText(link).then(()=>notify('Copied.'),()=>notify('Select the link and copy it manually.'))}>Copy private link</button></div>}
      <div role="status">{message}</div>
    </section>
    {members.map(m=><section key={m.id} className={s.box}>
      <div className={s.bar}><strong style={{overflowWrap:'anywhere'}}>{m.email}</strong><span>{m.state} {m.until&&' · '+new Date(m.until).toLocaleString('en-IN')}</span></div>
      <div className={s.fields}><button disabled={busy} onClick={()=>void run({action:'replace',id:m.id})}>New sign-in link · keep existing dates</button></div>
      {m.until&&<details><summary>Record verified UPI payment</summary>
        <form onSubmit={e=>{
          e.preventDefault();
          const form=e.currentTarget;
          const reference=new FormData(form).get('reference');
          if(confirm('Credit ₹199 to '+m.email+' for UTR '+reference+'?')){
            void run({action:'renew',id:m.id,reference});form.reset();
          }
        }}>
          <label>12-digit bank reference<input required name="reference" inputMode="numeric" pattern="[0-9]{12}"/></label>
          <label style={{display:'block'}}><input style={{width:20,minHeight:18}} type="checkbox" required/> I verified ₹199 received in my bank account.</label>
          <button disabled={busy} className={s.primary}>Credit one month</button>
        </form></details>}
    </section>)}
  </main>;
}
