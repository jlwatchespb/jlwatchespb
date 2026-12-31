import { redirect } from 'next/navigation';

export default async function ArchivedLoan({params}:{params:Promise<{id:string}>}) {
  const {id} = await params;
  redirect('/app/financeiro?ficha='+encodeURIComponent('/app/emprestimos/'+id));
}
