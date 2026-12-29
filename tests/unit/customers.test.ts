// Cadastro de cliente: documentos, telefones, endereço, validação e consultas de CEP/CNPJ (sem rede).
import assert from 'node:assert/strict';
import { isValidCnpj, isValidCpf, hasDocumentLength, maskCnpj, maskCpf } from '../../src/lib/document';
import { maskCep, maskPhone, STATES } from '../../src/lib/brazil';
import { COUNTRIES, joinPhone, splitPhone } from '../../src/lib/countries';
import { composeAddress, validateCustomerInput, type CustomerInput } from '../../src/lib/domain/customers';
import { formatPhone, telHref } from '../../src/lib/format';
import { fetchCep, fetchCnpj } from '../../src/lib/lookup';

// ---------------------------------------------------------------- documentos
assert.ok(isValidCpf('123.456.789-09') && isValidCpf('52998224725'));
for (const bad of ['123.456.789-00', '111.111.111-11', '123', '']) assert.equal(isValidCpf(bad), false, bad);
assert.ok(isValidCnpj('11.222.333/0001-81') && isValidCnpj('33000167000101'));
assert.ok(isValidCnpj('12.ABC.345/01DE-35'), 'CNPJ com letras (exemplo oficial da Receita)');
for (const bad of ['11.222.333/0001-80', '12.ABC.345/01DE-34', '00000000000000', '1122233300018A']) assert.equal(isValidCnpj(bad), false, bad);
assert.deepEqual(['1234', '1234567890912', '123456789'].map(maskCpf), ['123.4', '123.456.789-09', '123.456.789']);
assert.deepEqual(['112', '12abc34501de35'].map(maskCnpj), ['11.2', '12.ABC.345/01DE-35']);
assert.ok(hasDocumentLength('12345678900') && hasDocumentLength('12.ABC.345/01DE-35') && !hasDocumentLength('123') && !hasDocumentLength(null));

// ---------------------------------------------------------------- telefone e CEP
assert.deepEqual(['8', '839', '8399999', '8333334444', '83999998888', '5583999998888'].map(maskPhone), ['(8', '(83) 9', '(83) 9999-9', '(83) 3333-4444', '(83) 99999-8888', '(83) 99999-8888']);
assert.equal(maskPhone(''), '');
assert.equal(maskCep('58000123'), '58000-123');
assert.equal(STATES.length, 27);
assert.equal(COUNTRIES[0].code, 'BR');
assert.equal(new Set(COUNTRIES.map((c) => c.code)).size, COUNTRIES.length);
assert.ok(COUNTRIES.every((c) => /^\d{1,3}$/.test(c.dial) && c.name !== c.code), 'todo país tem nome e código de discagem');
assert.deepEqual(splitPhone('(83) 99999-9999'), { country: 'BR', number: '(83) 99999-9999' });
assert.deepEqual(splitPhone('+351 912 345 678'), { country: 'PT', number: '912 345 678' });
assert.deepEqual(splitPhone('+5583999998888'), { country: 'BR', number: '83999998888' });
assert.deepEqual(splitPhone('+1 305 555 1234'), { country: 'US', number: '305 555 1234' });
assert.equal(joinPhone('PT', '912 345 678'), '+351 912 345 678');
assert.equal(joinPhone('BR', '(83) 99999-9999'), '(83) 99999-9999');
assert.equal(joinPhone('PT', ' '), '');
assert.equal(formatPhone('+1 3055551234'), '+1 3055551234', 'número de fora não vira telefone do Brasil');
assert.deepEqual([telHref('+1 305-555'), telHref('(83) 9999')], ['tel:+1305555', 'tel:839999']);

// ---------------------------------------------------------------- validação
const check = (input: Partial<CustomerInput>, saved?: string) => validateCustomerInput({ name: 'Carlos', ...input }, saved);
const data = (input: Partial<CustomerInput>, saved?: string) => {
  const res = check(input, saved);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.data;
};
const error = (input: Partial<CustomerInput>) => {
  const res = check(input);
  return res.ok ? null : res.error;
};
assert.deepEqual([data({}).person_type, data({}).is_active, data({}).country, data({}).address], ['fisica', true, 'BR', null], 'só o nome basta no cadastro rápido');
assert.equal(data({ document: '11222333000181' }).person_type, 'juridica');
assert.equal(data({ document: '11222333000181' }).document, '11.222.333/0001-81');
assert.match(error({ document: '123.456.789-00' })!, /CPF inválido/);
assert.equal(data({ document: '123.456.789-00' }, '123.456.789-00').document, '123.456.789-00', 'documento antigo não trava a edição');
assert.match(error({ person_type: 'juridica', document: '123.456.789-09' })!, /CNPJ/);
assert.equal(data({ country: 'PT', document: 'AB 123' }).document, 'AB 123');
assert.match(error({ email: 'carlos@' })!, /E-mail/);
assert.match(error({ postal_code: '5800' })!, /CEP/);
assert.match(error({ state: 'Paraíba' })!, /estado/);
assert.match(error({ city_code: '12' })!, /município/);
assert.match(error({ country: 'ZZ' })!, /país/);
assert.match(error({ photo_path: 'loja/outra.jpg' })!, /Foto/);
assert.match(error({ state_registration_indicator: '3' })!, /indicador/);
assert.match(error({ extra_phones: [{ phone: '123', contact: 'Ana' }] })!, /secundário/);
assert.deepEqual(data({ extra_phones: [{ phone: ' (83) 3333-4444 ', contact: ' ' }, { phone: '', contact: '' }] }).extra_phones, [{ phone: '(83) 3333-4444', contact: null }]);

const home = { country: 'BR', postal_code: '58000-000', street: 'Rua A', street_number: '10', complement: 'Apto 2', district: 'Centro', city: 'João Pessoa', state: 'PB' };
assert.equal(composeAddress(home), 'Rua A, 10 - Apto 2 - Centro, João Pessoa/PB - CEP 58000-000');
assert.equal(composeAddress({ ...home, street: null }), null, 'sem rua não serve para o contrato');
assert.equal(data({ street: 'Rua Antiga, 5' }).address, 'Rua Antiga, 5', 'endereço antigo em uma linha não muda');
assert.equal(composeAddress({ ...home, country: 'PT', postal_code: '1000-001', street_number: null, complement: null, district: null, city: 'Lisboa', state: null }), 'Rua A, Lisboa - 1000-001 - Portugal');

// ---------------------------------------------------------------- consultas
type Reply = { status?: number; body?: unknown };
function mock(replies: Record<string, Reply>) {
  globalThis.fetch = (async (url: string) => {
    const key = Object.keys(replies).find((k) => url.includes(k));
    if (!key) throw new Error('rede fora');
    return new Response(JSON.stringify(replies[key].body ?? {}), { status: replies[key].status ?? 200 });
  }) as typeof fetch;
}
const cities = { body: [{ id: 4319505, nome: 'São Sebastião do Caí' }] };

async function lookups() {
  const viacep = { cep: '95760-000', logradouro: 'Rua Garibaldi', bairro: 'Vila Rica', localidade: 'Sao Sebastiao', uf: 'RS', ibge: '4319505' };
  mock({ viacep: { body: viacep }, servicodados: cities });
  assert.deepEqual(await fetchCep('95760000'), { postal_code: '95760-000', street: 'Rua Garibaldi', district: 'Vila Rica', city: 'São Sebastião do Caí', state: 'RS', city_code: '4319505' });
  mock({ viacep: { status: 500 }, 'cep/v2': { body: { state: 'RS', city: 'Porto Alegre', street: 'Rua B', neighborhood: 'Centro' } } });
  assert.equal((await fetchCep('90000000'))?.city, 'Porto Alegre', 'segundo serviço assume');
  mock({ viacep: { body: { erro: 'true' } }, 'cep/v2': { body: { state: 'PR', city: 'Sarandi' } } });
  assert.equal(await fetchCep('99999999'), null, 'CEP inexistente não recebe o endereço inventado pelo serviço reserva');
  mock({});
  await assert.rejects(fetchCep('95760000'));

  const receita = { razao_social: 'CAIXA ESCOLAR', nome_fantasia: '', ddd_telefone_1: '5136354333', cep: '95760000', descricao_tipo_de_logradouro: 'RUA', logradouro: 'GARIBALDI', numero: '070', bairro: 'VILA RICA', municipio: 'SAO SEBASTIAO DO CAI', uf: 'RS', codigo_municipio_ibge: 4319505, descricao_situacao_cadastral: 'BAIXADA' };
  const ws = { razao_social: 'CAIXA ESCOLAR', estabelecimento: { email: 'A@B.COM', estado: { sigla: 'RS' }, inscricoes_estaduais: [{ inscricao_estadual: '1', ativo: false, estado: { sigla: 'RS' } }, { inscricao_estadual: '2', ativo: true, estado: { sigla: 'SP' } }, { inscricao_estadual: '3', ativo: true, estado: { sigla: 'RS' } }] } };
  mock({ 'brasilapi.com.br/api/cnpj': { body: receita }, 'cnpj.ws': { body: ws }, servicodados: cities });
  assert.deepEqual(await fetchCnpj('11222333000181'), {
    name: 'CAIXA ESCOLAR', trade_name: '', email: 'a@b.com', phone: '(51) 3635-4333', postal_code: '95760-000', street: 'Rua Garibaldi', street_number: '070', complement: '', district: 'Vila Rica',
    city: 'São Sebastião do Caí', state: 'RS', city_code: '4319505', state_registration: '3', situation: 'BAIXADA',
  });
  mock({ 'brasilapi.com.br/api/cnpj': { status: 404 }, 'cnpj.ws': { status: 429 } });
  assert.equal(await fetchCnpj('11222333000181'), null);
  mock({ 'cnpj.ws': { status: 429 } });
  await assert.rejects(fetchCnpj('11222333000181'));
}

lookups().then(
  () => console.log('Cadastro de cliente: documentos, contatos, endereço e consultas validados.'),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
