import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { isState } from '@/lib/brazil';
import { isValidCnpj } from '@/lib/document';
import { fetchCep, fetchCities, fetchCnpj } from '@/lib/lookup';

const LOOKUPS: Record<string, { valid: (v: string) => boolean; run: (v: string) => Promise<unknown>; missing: string }> = {
  cep: { valid: (v) => /^\d{8}$/.test(v), run: fetchCep, missing: 'CEP não encontrado.' },
  cnpj: { valid: (v) => /^[A-Z0-9]{14}$/.test(v) && isValidCnpj(v), run: fetchCnpj, missing: 'CNPJ não encontrado na Receita.' },
  cidades: { valid: isState, run: fetchCities, missing: 'Estado não encontrado.' },
};

/** GET /api/consulta/cep/58000000 · /cnpj/11222333000181 · /cidades/PB. Só para quem está logado. */
export async function GET(_request: Request, { params }: { params: Promise<{ tipo: string; valor: string }> }) {
  const { tipo, valor } = await params;
  const lookup = Object.hasOwn(LOOKUPS, tipo) ? LOOKUPS[tipo] : null;
  if (!lookup || !lookup.valid(valor)) return Response.json({ error: 'Consulta inválida.' }, { status: 400 });
  if (!(await actionSession())) return Response.json({ error: NOT_AUTHENTICATED }, { status: 401 });
  try {
    const result = await lookup.run(valor);
    if (!result) return Response.json({ error: lookup.missing }, { status: 404 });
    return Response.json(result, { headers: { 'cache-control': 'private, no-store' } });
  } catch {
    return Response.json({ error: 'Consulta fora do ar agora. Preencha os dados à mão ou tente de novo.' }, { status: 503 });
  }
}
