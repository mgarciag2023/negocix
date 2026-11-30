// Broad retrieval synonyms; qualification remains exclusively name-based.
export const representativeSearchTerms = [
  'representacao', 'representação', 'representacoes', 'representações',
  'representante', 'representantes', 'representacao comercial',
  'representação comercial', 'representacoes comerciais', 'representações comerciais',
  'representante comercial', 'representantes comerciais',
  'representacao de produtos', 'representacao de vendas', 'representacoes de vendas',
  'representacao e comercio', 'comercio e representacoes',
  'representacao e distribuicao', 'distribuicao e representacoes',
  'escritorio de representacao', 'agencia de representacoes',
  'agente comercial', 'agentes comerciais', 'agenciamento comercial',
  'agenciamento de vendas', 'agenciamento de negocios',
  'intermediacao comercial', 'intermediacao de negocios',
  'intermediacao de vendas', 'intermediacao de produtos',
  'intermediarios do comercio', 'intermediario comercial',
  'representacao industrial', 'representacoes industriais',
  'representacao de alimentos', 'representacao de bebidas',
  'representacao de medicamentos', 'representacao de cosmeticos',
  'representacao de autopecas', 'representacao de moveis',
  'representacao de roupas', 'representacao de calcados',
  'representacao de materiais de construcao', 'representacao agropecuaria',
];

const normalize = (value: string) => value.normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function isRepresentativeSegment(segment: string): boolean {
  return /^(representantes?( comerciais)?|representac(ao|oes)( comerciais)?)$/.test(normalize(segment));
}

type RepresentativeCompany = {
  _segment?: string;
  nome_fantasia?: string | null;
  razao_social?: string | null;
};

export function matchesRepresentativeName(company: RepresentativeCompany): boolean {
  // Evaluate each legal/trading name separately, preventing unrelated fragments
  // in different names from creating a false commercial phrase.
  return [company.nome_fantasia, company.razao_social].some(value => {
    const name = normalize(value || '');
    if (/\b(associacao|sindicato|federacao|conselho|igreja|politic\w*)\b/.test(name)) return false;
    if (/\brepresentac(?:ao|oes)\s+(?:de\s+)?(artistica\w*|cultura\w*|teatra\w*|judicia\w*|juridica\w*|processua\w*|diplomatica\w*)\b/.test(name)) return false;
    if (/\b(representac(?:ao|oes)|representantes?)\b/.test(name)) return true;
    return /\b(?:agentes?\s+comercia(?:l|is)|agenciamento\s+(?:comercial|de\s+(?:vendas|negocios))|intermediac(?:ao|oes)\s+(?:comercia(?:l|is)|de\s+(?:vendas|negocios|produtos))|intermediarios?\s+(?:do\s+comercio|comercia(?:l|is)))\b/.test(name);
  });
}

export function passesRepresentativeSegment(company: RepresentativeCompany): boolean {
  return !isRepresentativeSegment(company._segment || '') || matchesRepresentativeName(company);
}