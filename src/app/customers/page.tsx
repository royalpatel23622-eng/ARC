import {connection} from 'next/server';
import {Suspense} from 'react';
import {notFound} from 'next/navigation';
import {getAuthenticatedUser} from '@/lib/auth/session';
import Customers from './Customers';

async function OwnerOnly(){
  await connection();
  const user=await getAuthenticatedUser();
  if(!user||user.mode!=='supabase'||user.id!==process.env.ARC_ESSENTIAL_OWNER_ID)notFound();
  return <Customers/>;
}
export default function Page(){
  return <Suspense fallback={null}><OwnerOnly/></Suspense>;
}
