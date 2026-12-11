// Shared retrieval and qualification for the toilet-paper manufacturing segment.
// Broad paper, hygiene, disposable or tissue terms never qualify a company alone.
export const toiletPaperIndustryTerms = Array.from(new Set([
  'papel higienico', 'papel higiênico', 'papeis higienicos', 'papéis higiênicos',
  'industria de papel higienico', 'indústria de papel higiênico',
  'industrias de papel higienico', 'indústrias de papel higiênico',
  'fabrica de papel higienico', 'fábrica de papel higiênico',
  'fabricante de papel higienico', 'fabricantes de papel higienico',
  'fabricacao de papel higienico', 'fabricação de papel higiênico',
  'producao de papel higienico', 'produção de papel higiênico',
  'manufatura de papel higienico',
  'conversao de papel higienico', 'conversão de papel higiênico',
  'conversora de papel higienico', 'conversora de papel higiênico',
  'beneficiamento de papel higienico',
  'papel higienico institucional', 'papel higiênico institucional',
  'bobina de papel higienico', 'bobinas de papel higienico',
]));

const normalize = (value: string) => value.normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const productPattern = /\bpape(?:l|is)\s+higienic(?:o|os)\b/;
const manufacturingPattern = /\b(?:industrias?|industrial|fabricas?|fabricantes?|fabricacao|manufatura|producao|conversao|conversoras?|transformacao|beneficiamento)\b/;
const nonManufacturerPattern = /\b(?:sindicatos?|sindical|associac(?:ao|oes)|federac(?:ao|oes)|conselhos?|igrejas?)\b/;
const hygienePaperManufacturingCnaes = new Set(['1742700', '1742799']);

type ToiletPaperCompany = {
  _segment?: string;
  nome_fantasia?: string | null;
  razao_social?: string | null;
  cnae_principal?: string | null;
};

export function isToiletPaperIndustrySegment(segment: string): boolean {
  return normalize(segment) === 'industrias de papel higienico';
}

export function hasToiletPaperProductName(company: ToiletPaperCompany): boolean {
  const name = normalize(`${company.nome_fantasia || ''} ${company.razao_social || ''}`);
  return productPattern.test(name) && !nonManufacturerPattern.test(name);
}

export function matchesToiletPaperIndustryName(company: ToiletPaperCompany): boolean {
  if (!hasToiletPaperProductName(company)) return false;
  const name = normalize(`${company.nome_fantasia || ''} ${company.razao_social || ''}`);
  return manufacturingPattern.test(name);
}

// The exact product must always be in the business name. The specific hygiene-paper
// manufacturing CNAE can corroborate production, but never establishes product relevance.
export function matchesToiletPaperIndustry(company: ToiletPaperCompany): boolean {
  if (matchesToiletPaperIndustryName(company)) return true;
  if (!hasToiletPaperProductName(company)) return false;
  const cnae = String(company.cnae_principal || '').replace(/\D/g, '');
  return hygienePaperManufacturingCnaes.has(cnae);
}

export function passesToiletPaperIndustry(company: ToiletPaperCompany): boolean {
  return !isToiletPaperIndustrySegment(company._segment || '') || matchesToiletPaperIndustry(company);
}
