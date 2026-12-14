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

export const toiletPaperSupplierTerms = Array.from(new Set([
  'papel higienico', 'papel higiênico', 'papeis higienicos', 'papéis higiênicos',
  'fornecedor de papel higienico', 'fornecedora de papel higienico',
  'fornecedores de papel higienico', 'fornecimento de papel higienico',
  'distribuidor de papel higienico', 'distribuidora de papel higienico',
  'distribuidores de papel higienico', 'distribuidoras de papel higienico',
  'atacadista de papel higienico', 'papel higienico atacado',
  'revenda de papel higienico', 'revendedor de papel higienico',
]));

export type VerifiedToiletPaperManufacturer = {
  cnpj: string;
  company: string;
  state: 'PR' | 'SC' | 'RS';
  evidence: string;
  source: string;
};

// Each CNPJ was matched to a manufacturing/product source, rather than accepted
// from the broad hygiene-paper CNAE alone. Branches are listed individually.
export const verifiedToiletPaperManufacturers: VerifiedToiletPaperManufacturer[] = [
  { cnpj: '75.655.720/0001-94', company: 'Sepac', state: 'PR', evidence: 'Produção de papéis higiênicos em Mallet/PR.', source: 'https://www.sepac.com.br/quem-somos' },
  { cnpj: '32.302.706/0001-02', company: 'Gogola / Climapel', state: 'PR', evidence: 'Indústria de Palmeira/PR com produção de papel higiênico.', source: 'https://climapel.com.br/' },
  { cnpj: '03.505.376/0002-27', company: 'Araucária Papéis — Ibema', state: 'PR', evidence: 'A filial de Ibema/PR produz papel higiênico.', source: 'https://grupobacarin.com.br/araucaria-papeis-2/' },
  { cnpj: '09.032.847/0001-22', company: 'NC Papéis', state: 'PR', evidence: 'Fabricante de papel higiênico em Pinhais/PR.', source: 'https://www.ncpapeis.com/' },
  { cnpj: '14.521.125/0001-71', company: 'Rigopel', state: 'PR', evidence: 'Fabricação própria de papel higiênico em Cascavel/PR.', source: 'https://rigopel.ind.br/' },
  { cnpj: '05.520.733/0001-70', company: 'Trópicos', state: 'PR', evidence: 'Indústria com linha de papéis higiênicos em Guarapuava/PR.', source: 'https://www.tropicos.ind.br/' },
  { cnpj: '14.356.101/0001-04', company: 'Personality Clean', state: 'PR', evidence: 'Fábrica de papel higiênico e papel toalha.', source: 'https://personalityclean.com.br/' },
  { cnpj: '13.069.832/0001-06', company: 'Truber', state: 'PR', evidence: 'Fábrica de papel higiênico em Ibiporã/PR.', source: 'https://truberpell.com.br/blogs/news/por-que-sua-empresa-deveria-comprar-direto-da-fabrica' },
  { cnpj: '18.144.078/0001-45', company: 'Ellopel', state: 'PR', evidence: 'Fábrica própria de papel higiênico institucional.', source: 'https://www.ellolimp.com.br/loja-fabrica-ellopel' },
  { cnpj: '78.908.266/0001-24', company: 'Mili — Curitiba', state: 'PR', evidence: 'Planta fabril de Curitiba/PR com produção de papéis higiênicos.', source: 'https://www.mili.com.br/amili/' },
  { cnpj: '04.368.522/0001-00', company: 'Papel Master Sul', state: 'PR', evidence: 'Fabricação de papel toalha e papel higiênico.', source: 'https://www.hagah.com.br/papel-master-sul-arthur-martins-30' },
  { cnpj: '19.700.629/0001-72', company: 'Pepel', state: 'PR', evidence: 'Razão social e CNAE de fabricação de papéis higiênicos.', source: 'https://paranaempresas.com.br/empresas/pr-parana/pinhais/5453/19700629000172/pepel-industria-e-comercio-de-papeis-higienicos-ltda' },

  { cnpj: '76.827.344/0001-30', company: 'Cia Canoinhas de Papel', state: 'SC', evidence: 'Parque fabril de Canoinhas/SC com produção de papel higiênico.', source: 'https://ciacanoinhas.com/empresa.html' },
  { cnpj: '10.397.012/0001-55', company: 'Kirius Pel', state: 'SC', evidence: 'Produção de papel higiênico em Itajaí/SC.', source: 'https://kiriuspel.com.br/' },
  { cnpj: '27.415.864/0001-20', company: 'Kirius Roll', state: 'SC', evidence: 'Unidade de fabricação vinculada à Kirius em Itajaí/SC.', source: 'https://kiriuspel.com.br/' },
  { cnpj: '18.294.350/0001-73', company: 'Jumupel', state: 'SC', evidence: 'Conversão de papéis higiênicos em Pinheiro Preto/SC.', source: 'https://jumupel.com.br/' },
  { cnpj: '00.392.172/0001-58', company: 'Papel Tangará', state: 'SC', evidence: 'Fábrica de papel higiênico em Pinheiro Preto/SC.', source: 'https://papeltangara.com.br/' },
  { cnpj: '03.636.418/0001-88', company: 'Santa Catarina Papéis', state: 'SC', evidence: 'Fabricação de bobinas para papel higiênico em Tangará/SC.', source: 'https://stapapeis.com.br/' },
  { cnpj: '78.534.674/0001-63', company: 'Ipel', state: 'SC', evidence: 'Fábrica de Indaial/SC com linhas de papéis higiênicos.', source: 'https://www.ipel.ind.br/sobre-nos' },
  { cnpj: '23.212.165/0001-22', company: 'Mister Paper', state: 'SC', evidence: 'Fábrica de Major Vieira/SC com produto higiênico para banheiros.', source: 'https://www.misterpaper.com.br/' },
  { cnpj: '40.384.908/0001-60', company: 'Aguipel', state: 'SC', evidence: 'Conversão de papel tissue e fabricação de papel higiênico em Pinheiro Preto/SC.', source: 'https://aguipel.com.br/' },
  { cnpj: '40.558.800/0001-47', company: 'Vipel', state: 'SC', evidence: 'Convertedora com linha de papéis higiênicos em Indaial/SC.', source: 'https://vipelpapel.com.br/' },
  { cnpj: '10.316.811/0001-50', company: 'Caprima', state: 'SC', evidence: 'Fabricação de bobinas de papel higiênico em Iomerê/SC.', source: 'https://caprima.com.br/' },
  { cnpj: '17.013.735/0001-52', company: 'Líder Papel Higiênico', state: 'SC', evidence: 'Nome e CNAE de fabricação de papel higiênico em Içara/SC.', source: 'https://www.datastone.com.br/consulta/empresa/17013735000152-lider-papel-higienico' },

  { cnpj: '90.792.797/0001-08', company: 'Astória Papéis — matriz', state: 'RS', evidence: 'Fabricação de papel higiênico em Gravataí/RS.', source: 'https://b2brazil.com.br/hotsite/astoriapapeislt' },
  { cnpj: '90.792.797/0002-80', company: 'Astória Papéis — unidade 0002', state: 'RS', evidence: 'Unidade da fabricante de papel higiênico em Gravataí/RS.', source: 'https://astoriapapeis.com.br/quem-somos/' },
  { cnpj: '90.792.797/0004-42', company: 'Astória Papéis — unidade 0004', state: 'RS', evidence: 'Unidade da fabricante de papel higiênico em Gravataí/RS.', source: 'https://astoriapapeis.com.br/quem-somos/' },
  { cnpj: '28.302.823/0001-90', company: 'HS Papéis', state: 'RS', evidence: 'Conversão e comercialização de papel higiênico em Portão/RS.', source: 'https://hspapeis.com.br/empresa.php' },
  { cnpj: '03.885.884/0001-05', company: "D'July", state: 'RS', evidence: 'Fabricação de papel higiênico em Estância Velha/RS.', source: 'https://djulypapeis.com.br/' },
  { cnpj: '19.687.948/0001-95', company: 'Jarau', state: 'RS', evidence: 'Convertedora de papel higiênico em Maratá/RS.', source: 'https://www.jarau.com.br/' },
  { cnpj: '10.432.320/0001-74', company: 'Melvis — matriz', state: 'RS', evidence: 'Produção de papel higiênico e bobinas em São Francisco de Paula/RS.', source: 'https://br.linkedin.com/company/melvis-pap%C3%A9is-ltda' },
  { cnpj: '10.432.320/0002-55', company: 'Melvis — unidade 0002', state: 'RS', evidence: 'Unidade da fabricante de papel higiênico em São Francisco de Paula/RS.', source: 'https://br.linkedin.com/company/melvis-pap%C3%A9is-ltda' },
  { cnpj: '03.871.187/0001-97', company: 'Claramax', state: 'RS', evidence: 'Fabricação de papéis higiênicos em Paulo Bento/RS.', source: 'https://www.claramax.com.br/quem-somos/' },
  { cnpj: '06.114.459/0001-00', company: 'Finopel', state: 'RS', evidence: 'Produção de papel higiênico em Lajeado/RS.', source: 'https://linkedin.com/company/grupofinopel' },
  { cnpj: '22.052.918/0001-17', company: 'Ropel', state: 'RS', evidence: 'Conversão de papéis higiênicos em Gravataí/RS.', source: 'https://ropelpapel.com.br/ropel' },
  { cnpj: '21.353.900/0001-92', company: 'Papersul', state: 'RS', evidence: 'Conversão de papel higiênico rolão em Vila Maria/RS.', source: 'https://www.papersul.com.br/' },
  { cnpj: '02.957.263/0001-19', company: 'Inovato', state: 'RS', evidence: 'Produção de papéis higiênicos em Paulo Bento/RS.', source: 'https://www.inovatopapeis.com.br/' },
  { cnpj: '34.315.955/0001-50', company: 'Padrão', state: 'RS', evidence: 'Linha de produção de papéis higiênicos.', source: 'https://www.padrao.ind.br/' },
  { cnpj: '09.499.059/0001-40', company: 'SRR / Papel Higiênico Padrão', state: 'RS', evidence: 'Razão social de indústria de papel higiênico e CNAE de fabricação.', source: 'https://www.padrao.ind.br/' },
  { cnpj: '09.410.227/0001-80', company: 'Valepel — matriz', state: 'RS', evidence: 'Fábrica de beneficiamento com papel higiênico institucional.', source: 'https://valepelpapeis.com.br/' },
  { cnpj: '09.410.227/0002-60', company: 'Valepel — unidade 0002', state: 'RS', evidence: 'Unidade da fábrica com papel higiênico institucional.', source: 'https://valepelpapeis.com.br/' },
  { cnpj: '09.488.643/0001-09', company: 'Naturapel', state: 'RS', evidence: 'Fabricação de papel higiênico em Erechim/RS.', source: 'https://naturapel-erechim.webnode.page/sobre-nos/' },
  { cnpj: '61.101.895/0028-65', company: 'Santher — Guaíba', state: 'RS', evidence: 'Unidade industrial de Guaíba/RS e linhas de papéis higiênicos.', source: 'https://www.santher.com.br/noticias' },
  { cnpj: '10.681.147/0001-48', company: 'Futura Papéis Higiênicos', state: 'RS', evidence: 'Razão social e CNAE de fabricação de papéis higiênicos.', source: 'https://consultas.plus/lista-de-empresas/rio-grande-do-sul/paulo-bento/10681147000148-futura-industria-e-comercio-de-papeis-higienicos-ltda/' },
  { cnpj: '47.704.435/0001-80', company: 'Consoladora', state: 'RS', evidence: 'Razão social e CNAE de fabricação de papéis higiênicos.', source: 'https://mapaindustrial.com.br/cnpj/47704435000180' },
  { cnpj: '17.742.932/0001-02', company: 'Pop Leve / R.P.Z.', state: 'RS', evidence: 'Nome fantasia de papéis higiênicos e fabricação de papel.', source: 'https://www.diariocidade.com/rs/coxilha/guia/pop-leve-papeis-higienicos-17742932000102/' },
];

export type VerifiedToiletPaperSupplier = {
  cnpj: string;
  company: string;
  state: 'PR' | 'SC' | 'RS';
  evidence: string;
  source: string;
};

// Suppliers are admitted only when a public source explicitly lists toilet paper
// and the CNPJ, address or phone can be matched to the registered company.
export const verifiedToiletPaperSuppliers: VerifiedToiletPaperSupplier[] = [
  { cnpj: '83.240.028/0006-38', company: 'Copapel — São José dos Pinhais', state: 'PR', evidence: 'Unidade paranaense que comercializa papel higiênico para empresas.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '83.240.028/0008-08', company: 'Copapel — Arapongas', state: 'PR', evidence: 'Unidade de Arapongas que comercializa papel higiênico para empresas.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '77.840.809/0001-56', company: 'Danny Mix', state: 'PR', evidence: 'Distribuidora de Palotina que fornece papel higiênico no atacado.', source: 'https://dannymix.com.br/distribuidora' },
  { cnpj: '49.547.438/0001-83', company: 'Ellolimp', state: 'PR', evidence: 'Divisão de distribuição com fornecimento de papel higiênico rolão.', source: 'https://www.ellolimp.com.br/solucoesb2b' },
  { cnpj: '38.597.422/0001-69', company: 'Águia Produtos Higiênicos', state: 'PR', evidence: 'Fornecedora de Curitiba com papel higiênico em seu portfólio.', source: 'https://aguiaprohigi.com.br/' },
  { cnpj: '17.988.102/0001-60', company: 'New Clean — Foz do Iguaçu', state: 'PR', evidence: 'Distribuidora que declara fornecer papel higiênico em Foz do Iguaçu.', source: 'https://newcleanfoz.com.br/' },

  { cnpj: '83.240.028/0005-57', company: 'Copapel — Palhoça', state: 'SC', evidence: 'Unidade de Palhoça que comercializa papel higiênico para empresas.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '83.240.028/0001-23', company: 'Copapel — Joinville matriz', state: 'SC', evidence: 'Matriz e centro de distribuição com papel higiênico no catálogo.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '83.240.028/0002-04', company: 'Copapel — Blumenau', state: 'SC', evidence: 'Unidade de Blumenau que comercializa papel higiênico para empresas.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '83.240.028/0011-03', company: 'Copapel — Joinville', state: 'SC', evidence: 'Unidade de Joinville vinculada à distribuidora com papel higiênico no catálogo.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '83.240.028/0007-19', company: 'Copapel — Chapecó', state: 'SC', evidence: 'Unidade de Chapecó que comercializa papel higiênico para empresas.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '83.240.028/0009-80', company: 'Copapel — Joinville loja', state: 'SC', evidence: 'Loja de Joinville vinculada à distribuidora com papel higiênico no catálogo.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '49.943.240/0001-19', company: 'Pack Distribuidora', state: 'SC', evidence: 'Distribuidora de Blumenau que fornece papel higiênico para empresas.', source: 'https://lp.packdistribuidora.com.br/' },

  { cnpj: '83.240.028/0010-14', company: 'Copapel — Porto Alegre', state: 'RS', evidence: 'Unidade de Porto Alegre que comercializa papel higiênico para empresas.', source: 'https://copapel.com.br/faq-produtos' },
  { cnpj: '58.993.543/0001-37', company: 'Personall Distribuidora', state: 'RS', evidence: 'Distribuidora de Novo Hamburgo especializada no fornecimento de papel higiênico.', source: 'https://www.personalldistribuidora.com.br/sobre' },
  { cnpj: '37.950.777/0001-27', company: 'Integral Suprimentos / IPS Log', state: 'RS', evidence: 'Distribuidora com papel higiênico na linha de descartáveis.', source: 'https://ipslog.com/' },
  { cnpj: '07.169.701/0001-06', company: 'Supriflex', state: 'RS', evidence: 'Distribuidora de Porto Alegre com papel higiênico entre seus suprimentos.', source: 'https://linkedin.com/company/supriflex-suprimentos-para-higiene-e-limpeza' },
  { cnpj: '28.592.835/0001-05', company: 'Centropel', state: 'RS', evidence: 'Fornecedora de Porto Alegre com categoria própria de papel higiênico.', source: 'https://centropel.com.br/' },
  { cnpj: '05.804.684/0001-06', company: 'POA Distribuidora', state: 'RS', evidence: 'Distribuidora de Cachoeirinha com papéis higiênicos à venda para empresas.', source: 'https://poadistribuidora.com.br/' },
  { cnpj: '07.072.095/0001-06', company: 'JL Doro', state: 'RS', evidence: 'Distribuidora de Passo Fundo com papel higiênico rolão no catálogo.', source: 'https://www.jldoro.com.br/produtos/441/papel-higienico-rolao' },
];

export const verifiedToiletPaperManufacturerCnpjs = verifiedToiletPaperManufacturers.map(item => item.cnpj);
export const verifiedToiletPaperSupplierCnpjs = verifiedToiletPaperSuppliers.map(item => item.cnpj);
export const verifiedToiletPaperCnpjs = [...verifiedToiletPaperManufacturerCnpjs, ...verifiedToiletPaperSupplierCnpjs];

const verifiedManufacturerByDigits = new Map(verifiedToiletPaperManufacturers.map(item => [item.cnpj.replace(/\D/g, ''), item]));
const verifiedSupplierByDigits = new Map(verifiedToiletPaperSuppliers.map(item => [item.cnpj.replace(/\D/g, ''), item]));
const verifiedByDigits = new Map([...verifiedToiletPaperManufacturers, ...verifiedToiletPaperSuppliers].map(item => [item.cnpj.replace(/\D/g, ''), item]));

const normalize = (value: string) => value.normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const productPattern = /\bpape(?:l|is)\s+higienic(?:o|os)\b/;
const manufacturingPattern = /\b(?:industrias?|industrial|fabricas?|fabricantes?|fabricacao|manufatura|producao|conversao|conversoras?|transformacao|beneficiamento)\b/;
const supplierPattern = /\b(?:distribuidoras?|distribuidores|distribuicao|fornecedors?|fornecedoras?|fornecedores|fornecimento|atacadistas?|atacado|revendedoras?|revendedores|revenda)\b/;
const nonManufacturerPattern = /\b(?:sindicatos?|sindical|associac(?:ao|oes)|federac(?:ao|oes)|conselhos?|igrejas?)\b/;
const hygienePaperManufacturingCnaes = new Set(['1742700', '1742799']);

type ToiletPaperCompany = {
  _segment?: string;
  _toiletPaperReviewedAs?: 'manufacturer' | 'supplier';
  _verifiedDisplayName?: string;
  nome_fantasia?: string | null;
  razao_social?: string | null;
  cnae_principal?: string | null;
  cnpj?: string | null;
};

export function isToiletPaperIndustrySegment(segment: string): boolean {
  return normalize(segment) === 'industrias de papel higienico';
}

export function isToiletPaperSupplierSegment(segment: string): boolean {
  return normalize(segment) === 'fornecedores e distribuidores de papel higienico';
}

export function isToiletPaperSegment(segment: string): boolean {
  return isToiletPaperIndustrySegment(segment) || isToiletPaperSupplierSegment(segment);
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

export function matchesToiletPaperSupplierName(company: ToiletPaperCompany): boolean {
  if (!hasToiletPaperProductName(company)) return false;
  const name = normalize(`${company.nome_fantasia || ''} ${company.razao_social || ''}`);
  return supplierPattern.test(name);
}

export function getToiletPaperVerification(company: ToiletPaperCompany): VerifiedToiletPaperManufacturer | VerifiedToiletPaperSupplier | undefined {
  return verifiedByDigits.get(String(company.cnpj || '').replace(/\D/g, ''));
}

// Reviewed manufacturers can qualify brands whose registered names omit the product.
export function matchesToiletPaperIndustry(company: ToiletPaperCompany): boolean {
  if (verifiedManufacturerByDigits.has(String(company.cnpj || '').replace(/\D/g, ''))) return true;
  if (!matchesToiletPaperIndustryName(company)) return false;
  const cnae = String(company.cnae_principal || '').replace(/\D/g, '');
  return hygienePaperManufacturingCnaes.has(cnae);
}

export function matchesToiletPaperSupplier(company: ToiletPaperCompany): boolean {
  return verifiedSupplierByDigits.has(String(company.cnpj || '').replace(/\D/g, '')) || matchesToiletPaperSupplierName(company);
}

// Manufacturers, suppliers and distributors share exact-product qualification;
// a generic hygiene or paper CNAE never qualifies an unreviewed company alone.
export function matchesToiletPaperBusiness(company: ToiletPaperCompany): boolean {
  return matchesToiletPaperIndustry(company) || matchesToiletPaperSupplier(company);
}

export function matchesToiletPaperSegment(company: ToiletPaperCompany): boolean {
  // Direct registry results carry a reviewed display name through later transforms;
  // their category-specific CNPJ list was already enforced before this marker existed.
  if (isToiletPaperSegment(company._segment || '') && company._verifiedDisplayName) return true;
  if (isToiletPaperIndustrySegment(company._segment || '')) {
    return company._toiletPaperReviewedAs === 'manufacturer' || matchesToiletPaperIndustry(company);
  }
  if (isToiletPaperSupplierSegment(company._segment || '')) {
    return company._toiletPaperReviewedAs === 'supplier' || matchesToiletPaperSupplier(company);
  }
  return true;
}

export function hasValidToiletPaperPhone(phone: string | null | undefined): boolean {
  let digits = (phone || '').replace(/\D/g, '');
  if (digits.startsWith('55') && (digits.length === 12 || digits.length === 13)) digits = digits.slice(2);
  const ddds = new Set(['11','12','13','14','15','16','17','18','19','21','22','24','27','28','31','32','33','34','35','37','38','41','42','43','44','45','46','47','48','49','51','53','54','55','61','62','63','64','65','66','67','68','69','71','73','74','75','77','79','81','82','83','84','85','86','87','88','89','91','92','93','94','95','96','97','98','99']);
  return ddds.has(digits.slice(0, 2)) && (/^\d{2}[2-5]\d{7}$/.test(digits) || /^\d{2}9\d{8}$/.test(digits));
}

export function passesToiletPaperIndustry(company: ToiletPaperCompany & { telefone_1?: string | null; telefone_2?: string | null }): boolean {
  return !isToiletPaperSegment(company._segment || '') || (matchesToiletPaperSegment(company) &&
    (hasValidToiletPaperPhone(company.telefone_1) || hasValidToiletPaperPhone(company.telefone_2)));
}
