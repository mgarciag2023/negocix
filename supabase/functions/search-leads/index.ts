import { seatingIndustryTerms, isSeatingIndustrySegment, matchesSeatingIndustryName, passesSeatingIndustry, hasValidSeatingPhone } from "../_shared/seating-industry.ts";
import { resolveLitoralSul } from "../_shared/litoral-sul.ts";
import { isSaoPauloCity, validSaoPauloZone, matchesSaoPauloZone } from '../_shared/sao-paulo-zones.ts';
import { barSearchTerms, isBarSegment, matchesBarName, passesBarSegment, deduplicateBars } from "../_shared/bar-segment.ts";
import { representativeSearchTerms, isRepresentativeSegment, matchesRepresentativeName, passesRepresentativeSegment } from "../_shared/representatives-segment.ts";
import { toiletPaperIndustryTerms, toiletPaperSupplierTerms, isToiletPaperSegment, isToiletPaperSupplierSegment, matchesToiletPaperSegment, passesToiletPaperIndustry, verifiedToiletPaperManufacturerCnpjs, verifiedToiletPaperSupplierCnpjs, hasValidToiletPaperPhone, getToiletPaperVerification } from "../_shared/toilet-paper-industry.ts";
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// ===== SEGMENT OVERRIDES (editáveis pelo admin via manage-segment) =====
// Map preenchido no início de cada request; aplicado em generateSearchTerms.
type OverrideRow = { segment_key: string; added_terms: string[]; removed_terms: string[] };
let SEGMENT_OVERRIDES: Map<string, OverrideRow> = new Map();
function normalizeSegKey(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
function applySegmentOverride(segment: string, terms: string[]): string[] {
  const key = normalizeSegKey(segment.split(",")[0]);
  const ov = SEGMENT_OVERRIDES.get(key);
  if (!ov) return terms;
  const removed = new Set((ov.removed_terms || []).map(t => t.toLowerCase().trim()));
  const out = new Set<string>();
  for (const t of terms) if (!removed.has(t.toLowerCase().trim())) out.add(t);
  for (const t of (ov.added_terms || [])) {
    const tn = (t || "").trim();
    if (tn && !removed.has(tn.toLowerCase())) out.add(tn);
  }
  return Array.from(out);
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, accept-encoding',
  'Access-Control-Expose-Headers': 'x-leads-count',
};

// ===== PHONE VALIDATION =====
function validatePhone(phone: string): { valid: boolean; normalized: string; isWhatsApp: boolean } {
  if (!phone) return { valid: false, normalized: '', isWhatsApp: false };
  const digitsOnly = phone.replace(/\D/g, '');
  if (digitsOnly.startsWith('55') && (digitsOnly.length === 12 || digitsOnly.length === 13)) {
    const isMobile = digitsOnly.length === 13 && digitsOnly.charAt(4) === '9';
    return { valid: true, normalized: `+${digitsOnly}`, isWhatsApp: isMobile };
  }
  if (digitsOnly.length === 10 || digitsOnly.length === 11) {
    const isMobile = digitsOnly.length === 11 && digitsOnly.charAt(2) === '9';
    return { valid: true, normalized: `+55${digitsOnly}`, isWhatsApp: isMobile };
  }
  if (digitsOnly.length >= 8) return { valid: true, normalized: phone, isWhatsApp: false };
  return { valid: false, normalized: '', isWhatsApp: false };
}

function isPhoneValid(phone: string | null): boolean {
  if (!phone || phone.trim() === '' || phone === '()-' || phone === '(0)0-' || phone === '(0000)0000-0000') return false;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 8;
}

// ===== TEXT NORMALIZATION =====
function normalizeText(str: string): string {
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

function chunkArray<T>(items: T[], size: number): T[][] {
  if (size <= 0) return [items];
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

// ===== CNAE MAPPING DESATIVADO =====
// CNAE mapping - only for highly specific segments where CNAE is a reliable indicator
function getCnaesForSegment(segment: string): string[] {
  const seg = segment.toLowerCase();
  const cnaeMap: { [key: string]: string[] } = {
    'loja de caça e pesca': ['4763604', '4789009', '9319101', '4763601', '4789099'],
    // Capas de chuva / guarda-chuvas / impermeáveis — CNAEs do nicho
    'fábricas de capas de chuva': ['3299001', '1354500', '2229302', '1412601'],
    'fabricas de capas de chuva': ['3299001', '1354500', '2229302', '1412601'],
    'fábrica de capas de chuva': ['3299001', '1354500', '2229302', '1412601'],
    'fabrica de capas de chuva': ['3299001', '1354500', '2229302', '1412601'],
    'artigos de caça, pesca e camping': ['4763604', '4789009', '9319101', '4763601', '4789099'],
    // ===== HIGH-VOLUME / CNAE-AMPLO: removidos do CNAE map (usar APENAS FTS por nome) =====
    // Removidos: pizzarias, padarias, restaurantes, lanchonetes, hamburguerias, churrascarias,
    // pastelarias, sorveterias, confeitarias, cafeterias, bares, açougues, pet shops,
    // farmácias, drogarias, academias, materiais de construção (e variações), lojas de tintas,
    // pisos/azulejos, revestimentos, ferragens, materiais elétricos, iluminação, decoração,
    // marmorarias, vidraçarias, serralherias, construtoras, empreiteiras, incorporadoras,
    // autopeças, oficinas mecânicas, lojas de pneus, borracharias, concessionárias,
    // agropecuária, casas agropecuárias, distribuidoras de alimentos/bebidas/autopeças,
    // laticínios, queijarias. Para esses, FTS por nome é mais preciso que CNAE.
    // ===== ESPECIALIZADOS / NICHO QUE AINDA USAM CNAE =====
    // Academias - CNAE específico para condicionamento físico
    'academias': ['9313100', '9319199'],
    'academia': ['9313100', '9319199'],
    // Hidráulica - CNAE específico do setor
    'lojas de materiais hidráulicos': ['4744003'],
    'lojas de materiais hidraulicos': ['4744003'],
    // Saúde especializada
    'farmácias de manipulação': ['4771702'],
    'farmacias de manipulacao': ['4771702'],
    // Distribuidoras especializadas - nome raramente é descritivo
    'distribuidoras de cosméticos': ['4646002', '4646001'],
    'distribuidoras de cosmeticos': ['4646002', '4646001'],
    'distribuidoras de embalagens': ['4686902', '4649408'],
    // ===== FRIOS / QUEIJOS / LATICÍNIOS (ATACADO) =====
    // Mantidos: distribuidores/atacado de frios, queijos, embutidos, laticínios, food service.
    // (Apenas o segmento 'laticínios' / 'queijarias' isolado foi removido.)
    'distribuidores de queijo': ['4634601', '4634699', '4637104', '4631100', '4639701', '4639702', '4691500', '1052000'],
    'distribuidores de queijos': ['4634601', '4634699', '4637104', '4631100', '4639701', '4639702', '4691500', '1052000'],
    'distribuidoras de queijo': ['4634601', '4634699', '4637104', '4631100', '4639701', '4639702', '4691500', '1052000'],
    'distribuidoras de queijos': ['4634601', '4634699', '4637104', '4631100', '4639701', '4639702', '4691500', '1052000'],
    'distribuidores de frios': ['4634601', '4634602', '4634699', '4637104', '4631100', '4639701', '4639702', '4691500'],
    'distribuidoras de frios': ['4634601', '4634602', '4634699', '4637104', '4631100', '4639701', '4639702', '4691500'],
    'distribuidores de embutidos': ['4634601', '4634699', '4639701', '4639702', '4691500'],
    'distribuidoras de embutidos': ['4634601', '4634699', '4639701', '4639702', '4691500'],
    'distribuidores de laticínios': ['4637104', '4631100', '4639701', '4691500', '1052000'],
    'distribuidoras de laticínios': ['4637104', '4631100', '4639701', '4691500', '1052000'],
    'distribuidores de laticinios': ['4637104', '4631100', '4639701', '4691500', '1052000'],
    'distribuidoras de laticinios': ['4637104', '4631100', '4639701', '4691500', '1052000'],
    'distribuidores de food service': ['4634601', '4634699', '4637104', '4639701', '4639702', '4691500', '4631100'],
    'distribuidoras de food service': ['4634601', '4634699', '4637104', '4639701', '4639702', '4691500', '4631100'],
    // Distribuidoras Agropecuárias — CNAEs de atacado agro puro-sangue
    'distribuidoras agropecuárias': ['4683400', '4692300', '4623101', '4623102', '4623103', '4623109', '4623199'],
    'distribuidoras agropecuarias': ['4683400', '4692300', '4623101', '4623102', '4623103', '4623109', '4623199'],
    'distribuidores agropecuários': ['4683400', '4692300', '4623101', '4623102', '4623103', '4623109', '4623199'],
    'distribuidores agropecuarios': ['4683400', '4692300', '4623101', '4623102', '4623103', '4623109', '4623199'],
    // Adegas / Vinhos — CNAEs exclusivos deste segmento (fabricação e fracionamento de vinho)
    'adegas e distribuidoras de vinhos': ['1112700', '4635403'],
    'adegas': ['1112700', '4635403'],
    // Cadeiras e Poltronas — móveis para sentar (estofados, madeira, metal, uso hospitalar)
    'indústrias de cadeiras e poltronas': ['3101200', '3102100', '3103900'],
    'industrias de cadeiras e poltronas': ['3101200', '3102100', '3103900'],
    // Cimento — fabricação de cimento, cal e artefatos de concreto
    'indústrias de cimentos': ['2394200', '2391200', '2392300'],
    'industrias de cimentos': ['2394200', '2391200', '2392300'],
    'cimentos': ['2394200', '2391200', '2392300'],
    // Mineração — extração de minérios metálicos e não metálicos
    'mineradoras': ['0710301', '0721901', '0722101', '0723101', '0725101', '0725201', '0725901', '0891600', '0899900'],
    'mineradora': ['0710301', '0721901', '0722101', '0723101', '0725101', '0725201', '0725901', '0891600', '0899900'],
    'mineração': ['0710301', '0721901', '0722101', '0723101', '0725101', '0725201', '0725901', '0891600', '0899900'],
    // Pedreiras — extração de pedra, areia e argila (brita)
    'pedreiras': ['0810001', '0810002'],
    'pedreira': ['0810001', '0810002'],
    // Usinagem de Precisão — COMPRADORES: indústrias que consomem peças usinadas
    'usinagem de precisão': ['2811900', '2812700', '2813500', '2814301', '2814302', '2815101', '2815102', '2821601', '2822401', '2823200', '2824101', '2825900', '2829101', '2829199', '2831300', '2832100', '2833000', '2840200', '2851800', '2852600', '2853400', '2854200', '2861500', '2862300', '2863100', '2864000', '2865800', '2866600', '2869100', '2910701', '2910702', '2920401', '2930101', '2930102', '2941700', '2942500', '2943300', '2944100', '2945000', '2949201', '2949299', '3031800', '3032600', '3041500', '3042300', '3050400', '3250701', '3250702', '3250709', '2660400', '2610800', '2621300', '2751100', '2790201', '2790299', '2710401', '2710403', '2721000', '2722801'],
    'usinagem de precisao': ['2811900', '2812700', '2813500', '2814301', '2814302', '2815101', '2815102', '2821601', '2822401', '2823200', '2824101', '2825900', '2829101', '2829199', '2831300', '2832100', '2833000', '2840200', '2851800', '2852600', '2853400', '2854200', '2861500', '2862300', '2863100', '2864000', '2865800', '2866600', '2869100', '2910701', '2910702', '2920401', '2930101', '2930102', '2941700', '2942500', '2943300', '2944100', '2945000', '2949201', '2949299', '3031800', '3032600', '3041500', '3042300', '3050400', '3250701', '3250702', '3250709', '2660400', '2610800', '2621300', '2751100', '2790201', '2790299', '2710401', '2710403', '2721000', '2722801'],
  };

  return cnaeMap[seg] || [];
}

// ===== CATEGORY SEARCH TERMS MAPPING =====
// Maps user-facing segment names to search terms for matching against nome_fantasia and descricao_cnae
function generateSearchTerms(segment: string): string[] {
  const term = segment.split(',')[0].trim().toLowerCase();
  
  const categoryTerms: { [key: string]: string[] } = {
    // ===== INDÚSTRIAS (TODOS OS TIPOS) =====
    'adubos agrícolas e fertilizantes': ['adubo', 'adubos', 'adubo agricola', 'adubo agrícola', 'adubos agricolas', 'adubos agrícolas', 'fertilizante', 'fertilizantes', 'fertilizantes agricolas', 'fertilizantes agrícolas', 'adubos e fertilizantes', 'fertilizantes e adubos', 'revenda de adubos', 'revenda de fertilizantes', 'distribuidora de adubos', 'distribuidora de fertilizantes', 'distribuidor de fertilizantes', 'fabrica de adubos', 'fábrica de adubos', 'fabrica de fertilizantes', 'fábrica de fertilizantes', 'fabricante de fertilizantes', 'fabricante de adubos', 'industria de fertilizantes', 'indústria de fertilizantes', 'industria de adubos', 'indústria de adubos', 'npk', 'ureia', 'uréia', 'superfosfato', 'fosfato', 'cloreto de potassio', 'cloreto de potássio', 'sulfato de amonio', 'sulfato de amônio', 'calcario agricola', 'calcário agrícola', 'cal agricola', 'cal agrícola', 'gesso agricola', 'gesso agrícola', 'corretivo de solo', 'corretivos de solo', 'nutricao vegetal', 'nutrição vegetal', 'nutrientes para plantas', 'adubo organico', 'adubo orgânico', 'adubo organomineral', 'fertilizante organico', 'fertilizante orgânico', 'fertilizante foliar', 'fertilizantes foliares', 'adubo foliar', 'fertirrigação', 'fertirrigacao', 'insumos agricolas', 'insumos agrícolas', 'insumos agropecuarios', 'insumos agropecuários', 'loja de insumos agricolas', 'loja de insumos agrícolas', 'revenda agropecuaria', 'revenda agropecuária', 'cooperativa agropecuaria', 'cooperativa agropecuária', 'cooperativa agricola', 'cooperativa agrícola', 'agropecuaria e fertilizantes', 'agropecuária e fertilizantes', 'casa de adubos', 'loja de adubos', 'loja de fertilizantes', 'adubacao', 'adubação', 'micronutrientes', 'adubo nitrogenado', 'fertilizante nitrogenado', 'adubo fosfatado', 'fertilizante potassico', 'fertilizante potássico'],
    'adubos agricolas e fertilizantes': ['adubo', 'adubos', 'adubo agricola', 'adubo agrícola', 'adubos agricolas', 'adubos agrícolas', 'fertilizante', 'fertilizantes', 'fertilizantes agricolas', 'fertilizantes agrícolas', 'adubos e fertilizantes', 'fertilizantes e adubos', 'revenda de adubos', 'revenda de fertilizantes', 'distribuidora de adubos', 'distribuidora de fertilizantes', 'distribuidor de fertilizantes', 'fabrica de adubos', 'fábrica de adubos', 'fabrica de fertilizantes', 'fábrica de fertilizantes', 'fabricante de fertilizantes', 'fabricante de adubos', 'industria de fertilizantes', 'indústria de fertilizantes', 'industria de adubos', 'indústria de adubos', 'npk', 'ureia', 'uréia', 'superfosfato', 'fosfato', 'cloreto de potassio', 'cloreto de potássio', 'sulfato de amonio', 'sulfato de amônio', 'calcario agricola', 'calcário agrícola', 'cal agricola', 'cal agrícola', 'gesso agricola', 'gesso agrícola', 'corretivo de solo', 'corretivos de solo', 'nutricao vegetal', 'nutrição vegetal', 'nutrientes para plantas', 'adubo organico', 'adubo orgânico', 'adubo organomineral', 'fertilizante organico', 'fertilizante orgânico', 'fertilizante foliar', 'fertilizantes foliares', 'adubo foliar', 'fertirrigação', 'fertirrigacao', 'insumos agricolas', 'insumos agrícolas', 'insumos agropecuarios', 'insumos agropecuários', 'loja de insumos agricolas', 'loja de insumos agrícolas', 'revenda agropecuaria', 'revenda agropecuária', 'cooperativa agropecuaria', 'cooperativa agropecuária', 'cooperativa agricola', 'cooperativa agrícola', 'agropecuaria e fertilizantes', 'agropecuária e fertilizantes', 'casa de adubos', 'loja de adubos', 'loja de fertilizantes', 'adubacao', 'adubação', 'micronutrientes', 'adubo nitrogenado', 'fertilizante nitrogenado', 'adubo fosfatado', 'fertilizante potassico', 'fertilizante potássico'],
    'fertilizantes': ['adubo', 'adubos', 'adubo agricola', 'adubo agrícola', 'adubos agricolas', 'adubos agrícolas', 'fertilizante', 'fertilizantes', 'fertilizantes agricolas', 'fertilizantes agrícolas', 'adubos e fertilizantes', 'fertilizantes e adubos', 'revenda de adubos', 'revenda de fertilizantes', 'distribuidora de adubos', 'distribuidora de fertilizantes', 'distribuidor de fertilizantes', 'fabrica de adubos', 'fábrica de adubos', 'fabrica de fertilizantes', 'fábrica de fertilizantes', 'fabricante de fertilizantes', 'fabricante de adubos', 'industria de fertilizantes', 'indústria de fertilizantes', 'industria de adubos', 'indústria de adubos', 'npk', 'ureia', 'uréia', 'superfosfato', 'fosfato', 'cloreto de potassio', 'cloreto de potássio', 'sulfato de amonio', 'sulfato de amônio', 'calcario agricola', 'calcário agrícola', 'cal agricola', 'cal agrícola', 'gesso agricola', 'gesso agrícola', 'corretivo de solo', 'corretivos de solo', 'nutricao vegetal', 'nutrição vegetal', 'nutrientes para plantas', 'adubo organico', 'adubo orgânico', 'adubo organomineral', 'fertilizante organico', 'fertilizante orgânico', 'fertilizante foliar', 'fertilizantes foliares', 'adubo foliar', 'fertirrigação', 'fertirrigacao', 'insumos agricolas', 'insumos agrícolas', 'insumos agropecuarios', 'insumos agropecuários', 'loja de insumos agricolas', 'loja de insumos agrícolas', 'revenda agropecuaria', 'revenda agropecuária', 'cooperativa agropecuaria', 'cooperativa agropecuária', 'cooperativa agricola', 'cooperativa agrícola', 'agropecuaria e fertilizantes', 'agropecuária e fertilizantes', 'casa de adubos', 'loja de adubos', 'loja de fertilizantes', 'adubacao', 'adubação', 'micronutrientes', 'adubo nitrogenado', 'fertilizante nitrogenado', 'adubo fosfatado', 'fertilizante potassico', 'fertilizante potássico'],
    'adubos': ['adubo', 'adubos', 'adubo agricola', 'adubo agrícola', 'adubos agricolas', 'adubos agrícolas', 'fertilizante', 'fertilizantes', 'fertilizantes agricolas', 'fertilizantes agrícolas', 'adubos e fertilizantes', 'fertilizantes e adubos', 'revenda de adubos', 'revenda de fertilizantes', 'distribuidora de adubos', 'distribuidora de fertilizantes', 'distribuidor de fertilizantes', 'fabrica de adubos', 'fábrica de adubos', 'fabrica de fertilizantes', 'fábrica de fertilizantes', 'fabricante de fertilizantes', 'fabricante de adubos', 'industria de fertilizantes', 'indústria de fertilizantes', 'industria de adubos', 'indústria de adubos', 'npk', 'ureia', 'uréia', 'superfosfato', 'fosfato', 'cloreto de potassio', 'cloreto de potássio', 'sulfato de amonio', 'sulfato de amônio', 'calcario agricola', 'calcário agrícola', 'cal agricola', 'cal agrícola', 'gesso agricola', 'gesso agrícola', 'corretivo de solo', 'corretivos de solo', 'nutricao vegetal', 'nutrição vegetal', 'nutrientes para plantas', 'adubo organico', 'adubo orgânico', 'adubo organomineral', 'fertilizante organico', 'fertilizante orgânico', 'fertilizante foliar', 'fertilizantes foliares', 'adubo foliar', 'fertirrigação', 'fertirrigacao', 'insumos agricolas', 'insumos agrícolas', 'insumos agropecuarios', 'insumos agropecuários', 'loja de insumos agricolas', 'loja de insumos agrícolas', 'revenda agropecuaria', 'revenda agropecuária', 'cooperativa agropecuaria', 'cooperativa agropecuária', 'cooperativa agricola', 'cooperativa agrícola', 'agropecuaria e fertilizantes', 'agropecuária e fertilizantes', 'casa de adubos', 'loja de adubos', 'loja de fertilizantes', 'adubacao', 'adubação', 'micronutrientes', 'adubo nitrogenado', 'fertilizante nitrogenado', 'adubo fosfatado', 'fertilizante potassico', 'fertilizante potássico'],
    'indústrias': ['industria', 'indústria', 'industrias', 'indústrias', 'industrial', 'industriais', 'fabrica', 'fábrica', 'fabricas', 'fábricas', 'fabricante', 'fabricantes', 'metalurgica', 'metalúrgica', 'metalurgicas', 'metalúrgicas', 'siderurgica', 'siderúrgica', 'siderurgicas', 'siderúrgicas', 'fundicao', 'fundição', 'usina', 'usinas', 'usinagem', 'moagem', 'beneficiamento', 'tratamento termico', 'tratamento térmico', 'parque industrial', 'distrito industrial', 'centro industrial'],
    'industrias': ['industria', 'indústria', 'industrias', 'indústrias', 'industrial', 'industriais', 'fabrica', 'fábrica', 'fabricas', 'fábricas', 'fabricante', 'fabricantes', 'metalurgica', 'metalúrgica', 'metalurgicas', 'metalúrgicas', 'siderurgica', 'siderúrgica', 'siderurgicas', 'siderúrgicas', 'fundicao', 'fundição', 'usina', 'usinas', 'usinagem', 'moagem', 'beneficiamento', 'tratamento termico', 'tratamento térmico', 'parque industrial', 'distrito industrial', 'centro industrial'],
    'indústrias de cimentos': ['cimento', 'cimentos', 'cimenteira', 'cimenteiras', 'fabrica de cimento', 'fábrica de cimento', 'industria de cimento', 'indústria de cimento', 'fabricante de cimento', 'cimento portland', 'argamassa', 'argamassas', 'fabrica de argamassa', 'fábrica de argamassa', 'industria de argamassa', 'concreto usinado', 'concreto pronto', 'usina de concreto', 'central de concreto', 'fabrica de concreto', 'fábrica de concreto', 'cal hidratada', 'fabrica de cal', 'fábrica de cal', 'calcario', 'calcário', 'fibrocimento', 'telhas de fibrocimento', 'blocos de concreto', 'fabrica de blocos de concreto', 'fábrica de blocos de concreto', 'pre-moldados de concreto', 'pré-moldados de concreto', 'artefatos de cimento', 'artefatos de concreto', 'fabrica de artefatos de concreto', 'cimentos e argamassas'],
    'industrias de cimentos': ['cimento', 'cimentos', 'cimenteira', 'cimenteiras', 'fabrica de cimento', 'fábrica de cimento', 'industria de cimento', 'indústria de cimento', 'fabricante de cimento', 'cimento portland', 'argamassa', 'argamassas', 'fabrica de argamassa', 'fábrica de argamassa', 'industria de argamassa', 'concreto usinado', 'concreto pronto', 'usina de concreto', 'central de concreto', 'fabrica de concreto', 'fábrica de concreto', 'cal hidratada', 'fabrica de cal', 'fábrica de cal', 'calcario', 'calcário', 'fibrocimento', 'telhas de fibrocimento', 'blocos de concreto', 'fabrica de blocos de concreto', 'fábrica de blocos de concreto', 'pre-moldados de concreto', 'pré-moldados de concreto', 'artefatos de cimento', 'artefatos de concreto', 'fabrica de artefatos de concreto', 'cimentos e argamassas'],
    'cimentos': ['cimento', 'cimentos', 'cimenteira', 'cimenteiras', 'fabrica de cimento', 'fábrica de cimento', 'industria de cimento', 'indústria de cimento', 'fabricante de cimento', 'cimento portland', 'argamassa', 'argamassas', 'fabrica de argamassa', 'fábrica de argamassa', 'industria de argamassa', 'concreto usinado', 'concreto pronto', 'usina de concreto', 'central de concreto', 'fabrica de concreto', 'fábrica de concreto', 'cal hidratada', 'fabrica de cal', 'fábrica de cal', 'calcario', 'calcário', 'fibrocimento', 'telhas de fibrocimento', 'blocos de concreto', 'fabrica de blocos de concreto', 'fábrica de blocos de concreto', 'pre-moldados de concreto', 'pré-moldados de concreto', 'artefatos de cimento', 'artefatos de concreto', 'fabrica de artefatos de concreto', 'cimentos e argamassas'],
    'mineradoras': ['mineradora', 'mineradoras', 'mineracao', 'mineração', 'extracao mineral', 'extração mineral', 'extracao de minerio', 'extração de minério', 'minerio de ferro', 'minério de ferro', 'minerio', 'minério', 'exploracao mineral', 'exploração mineral', 'lavra', 'lavra mineral', 'mineracao de ouro', 'mineração de ouro', 'mineracao de ferro', 'mineração de ferro', 'mineracao de cobre', 'mineração de cobre', 'extracao de ouro', 'extração de ouro', 'bauxita', 'niquel', 'níquel', 'minerio de manganes', 'minério de manganês', 'manganes', 'manganês', 'cassiterita', 'beneficiamento mineral', 'beneficiamento de minerio', 'beneficiamento de minério', 'jazida', 'jazida mineral', 'pesquisa mineral', 'mineracao a ceu aberto', 'mineração a céu aberto', 'mina de ferro', 'mina de ouro', 'mina de cobre'],
    'mineradora': ['mineradora', 'mineradoras', 'mineracao', 'mineração', 'extracao mineral', 'extração mineral', 'extracao de minerio', 'extração de minério', 'minerio de ferro', 'minério de ferro', 'minerio', 'minério', 'exploracao mineral', 'exploração mineral', 'lavra', 'lavra mineral', 'mineracao de ouro', 'mineração de ouro', 'mineracao de ferro', 'mineração de ferro', 'mineracao de cobre', 'mineração de cobre', 'extracao de ouro', 'extração de ouro', 'bauxita', 'niquel', 'níquel', 'minerio de manganes', 'minério de manganês', 'manganes', 'manganês', 'cassiterita', 'beneficiamento mineral', 'beneficiamento de minerio', 'beneficiamento de minério', 'jazida', 'jazida mineral', 'pesquisa mineral', 'mineracao a ceu aberto', 'mineração a céu aberto', 'mina de ferro', 'mina de ouro', 'mina de cobre'],
    'mineração': ['mineradora', 'mineradoras', 'mineracao', 'mineração', 'extracao mineral', 'extração mineral', 'extracao de minerio', 'extração de minério', 'minerio de ferro', 'minério de ferro', 'minerio', 'minério', 'exploracao mineral', 'exploração mineral', 'lavra', 'lavra mineral', 'mineracao de ouro', 'mineração de ouro', 'mineracao de ferro', 'mineração de ferro', 'mineracao de cobre', 'mineração de cobre', 'extracao de ouro', 'extração de ouro', 'bauxita', 'niquel', 'níquel', 'minerio de manganes', 'minério de manganês', 'manganes', 'manganês', 'cassiterita', 'beneficiamento mineral', 'beneficiamento de minerio', 'beneficiamento de minério', 'jazida', 'jazida mineral', 'pesquisa mineral', 'mineracao a ceu aberto', 'mineração a céu aberto', 'mina de ferro', 'mina de ouro', 'mina de cobre'],
    'pedreiras': ['pedreira', 'pedreiras', 'brita', 'britas', 'britador', 'britadores', 'britagem', 'extracao de pedra', 'extração de pedra', 'pedra britada', 'cascalho', 'areia e brita', 'rachao', 'rachão', 'pedrisco', 'saibro', 'bica corrida', 'basalto', 'extracao de basalto', 'extração de basalto', 'mina de pedra', 'cava', 'lavra de pedra', 'pedreira de granito', 'pedreira de brita', 'usina de britagem', 'central de britagem', 'mineracao de pedra', 'mineração de pedra', 'extracao de brita', 'extração de brita', 'produtora de brita', 'po de pedra', 'pó de pedra', 'areia de brita'],
    'pedreira': ['pedreira', 'pedreiras', 'brita', 'britas', 'britador', 'britadores', 'britagem', 'extracao de pedra', 'extração de pedra', 'pedra britada', 'cascalho', 'areia e brita', 'rachao', 'rachão', 'pedrisco', 'saibro', 'bica corrida', 'basalto', 'extracao de basalto', 'extração de basalto', 'mina de pedra', 'cava', 'lavra de pedra', 'pedreira de granito', 'pedreira de brita', 'usina de britagem', 'central de britagem', 'mineracao de pedra', 'mineração de pedra', 'extracao de brita', 'extração de brita', 'produtora de brita', 'po de pedra', 'pó de pedra', 'areia de brita'],
    // ===== FÁBRICAS ADICIONADAS =====
    'indústrias de cadeiras e poltronas': seatingIndustryTerms,
    'industrias de cadeiras e poltronas': seatingIndustryTerms,
    'fábricas de bolsas': ['fabrica de bolsas', 'fábrica de bolsas', 'fabricas de bolsas', 'fábricas de bolsas', 'industria de bolsas', 'indústria de bolsas', 'confeccao de bolsas', 'confecção de bolsas', 'fabricacao de bolsas', 'fabricação de bolsas', 'bolsas e mochilas', 'fabrica de mochilas', 'fábrica de mochilas', 'industria de mochilas', 'fabrica de malas', 'fábrica de malas', 'industria de malas', 'artefatos de couro', 'artefatos em couro', 'bolsas em couro', 'bolsas de couro fabrica', 'fabrica de carteiras', 'industria de carteiras', 'fabrica de cintos', 'industria de cintos', 'marroquinaria', 'fabrica de necessaires', 'fabrica de sacolas de tecido', 'fabrica de ecobags', 'ecobag', 'fabrica de bolsas termicas', 'fábrica de bolsas térmicas', 'bolsas termicas', 'fabrica de pastas executivas', 'industria de artigos de viagem', 'fabrica de bolsas personalizadas'],
    'fábricas de bolas': ['fabrica de bolas', 'fábrica de bolas', 'fabricas de bolas', 'fábricas de bolas', 'industria de bolas', 'indústria de bolas', 'fabricacao de bolas', 'fabricação de bolas', 'bolas esportivas fabrica', 'fabrica de bolas de futebol', 'fabrica de bolas de volei', 'fabrica de bolas de vôlei', 'fabrica de bolas de basquete', 'fabrica de bolas de futsal', 'fabrica de bolas de handebol', 'industria de material esportivo', 'indústria de material esportivo', 'fabrica de artigos esportivos', 'fábrica de artigos esportivos', 'industria de artigos esportivos', 'fabricante de bolas', 'costura de bolas', 'bolas oficiais fabrica', 'fabrica de bolas infantis', 'fabrica de bolas de borracha', 'fabrica de bolas de pilates', 'fabrica de bolas de ginastica', 'fábrica de bolas de ginástica'],
    'fábricas de capas de chuva': ['fabrica de capas de chuva', 'fábrica de capas de chuva', 'fabricas de capas de chuva', 'fábricas de capas de chuva', 'industria de capas de chuva', 'indústria de capas de chuva', 'capas de chuva', 'capa de chuva', 'fabricacao de capas de chuva', 'fabricação de capas de chuva', 'confeccao de capas de chuva', 'confecção de capas de chuva', 'capas de chuva industrial', 'fabrica de capas plasticas', 'fábrica de capas plásticas', 'vestuario impermeavel', 'vestuário impermeável', 'roupa impermeavel', 'roupas impermeaveis', 'conjunto de chuva', 'capa de motoqueiro', 'capa para motociclista', 'capa motoboy', 'fabrica de galochas', 'galochas', 'fabrica de ponchos', 'poncho', 'ponchos impermeaveis', 'industria de pvc vestuario', 'fabrica de guarda chuva', 'fábrica de guarda-chuva', 'guarda chuva', 'guarda chuvas fabrica', 'guarda sol', 'epi capa de chuva', 'fabrica de epi vestuario', 'capas impermeaveis', 'capas impermeáveis', 'impermeaveis', 'impermeáveis', 'impermeavel', 'confeccao de epi', 'confecção de epi', 'vestimenta de seguranca', 'vestimenta de segurança', 'vestimentas impermeaveis', 'fabrica de lonas', 'lonas plasticas', 'lonas plásticas', 'artefatos de pvc', 'artefatos plasticos pvc', 'plasticos flexiveis', 'plásticos flexíveis', 'fabrica de encerados', 'encerados', 'tecidos impermeaveis', 'tecidos impermeáveis', 'tecido plastificado', 'fabrica de aventais', 'aventais plasticos', 'fabrica de botas de borracha', 'artefatos de borracha vestuario', 'capas para motociclistas', 'roupas para chuva', 'equipamentos de protecao individual', 'equipamentos de proteção individual', 'confeccao de uniformes industriais'],
    // ===== ALIMENTAÇÃO / RESTAURANTES =====
    // "Restaurantes" é amplo: inclui todos os subtipos (pizzarias, hamburguerias, etc.)
    'restaurantes': ['restaurante', 'restaurantes', 'self service', 'bistro', 'bistrô', 'comida', 'bar e restaurante', 'cantina', 'buffet', 'por quilo', 'grelhados', 'cozinha', 'pizzaria', 'pizza', 'hamburgueria', 'burger', 'lanchonete', 'churrascaria', 'rodizio', 'rodízio', 'espetaria', 'marmitaria', 'rotisserie', 'sushi', 'temakeria', 'trattoria', 'taqueria', 'restaurante a la carte', 'restaurante à la carte', 'casa de massas', 'cozinha contemporanea', 'cozinha contemporânea', 'restaurante familiar', 'culinaria internacional', 'casa de carnes restaurante'],
    // Subtipos específicos: NÃO incluem restaurantes genéricos
    'pizzarias': ['pizzaria', 'pizza', 'pizzas', 'pizzaiolo', 'rodizio de pizza', 'rodízio de pizza', 'delivery de pizza', 'pizza italiana', 'pizza napolitana', 'pizza artesanal', 'pizzaria delivery', 'pizza forno a lenha', 'pizza e massas', 'massas e pizzas', 'pizzaria forneria', 'forno a lenha pizzaria', 'pizza gourmet', 'pizza light', 'disco de pizza', 'calzone', 'pizza doce', 'pizza salgada', 'pizzaria express', 'pizza by slice'],
    'hamburguerias': ['hamburgueria', 'hamburguerias', 'burger', 'burgers', 'hamburguer', 'hambúrguer', 'hamburger', 'smash burger', 'smashburger', 'artesanal burger', 'burger artesanal', 'hamburgueria artesanal', 'hamburgueria gourmet', 'burger gourmet', 'burger house', 'casa do hamburguer', 'casa do burger', 'mundo do burger', 'rei do burger', 'império do burger', 'burgueria', 'burgaria', 'burguer', 'burguers', 'burger bar', 'burger shop', 'burger truck', 'burger express', 'burger delivery', 'hamburgueria delivery', 'cheeseburger', 'cheddar burger', 'bacon burger', 'double burger', 'big burger', 'mega burger', 'fat burger', 'craft burger', 'burger premium', 'angus burger', 'burger americano'],
    'lanchonetes': ['lanchonete', 'lanchonetes', 'lanche', 'lanches', 'fast food', 'fast-food', 'casa de lanches', 'casa do lanche', 'lancheria', 'lancherias', 'lancheria artesanal', 'lanchonete express', 'lanchonete delivery', 'lanchonete 24 horas', 'lanchonete 24h', 'lanchonete popular', 'lanchonete tradicional', 'lanchonete do bairro', 'lanchonete escolar', 'lanchonete e restaurante', 'casa do x', 'x burger lanchonete', 'mister lanche', 'mr lanche', 'super lanches', 'top lanches', 'big lanches', 'lanche rápido', 'lanche rapido', 'lancheria gaucha', 'lancheria gaúcha', 'casa de salgados e lanches', 'lanchonete e salgados', 'lanche e suco', 'lanchonete fitness', 'lanche fit', 'sanduicheria', 'sanduicherias', 'sanduba', 'casa do sanduba', 'casa do sanduiche', 'sandwich house'],
    'pastelarias': ['pastelaria', 'pastelarias', 'pastel', 'pasteis', 'pastéis', 'casa do pastel', 'casa de pastel', 'pastel de feira', 'pastelaria express', 'pastel artesanal', 'pastel de forno', 'pastelaria delivery', 'pastel gigante', 'pastelaria oriental', 'pastelaria japonesa', 'pastelaria chinesa', 'pastelaria express delivery', 'pastel grelhado', 'pastel doce', 'pastel salgado', 'pastel de carne', 'pastel de queijo', 'pastel de palmito', 'pastel de frango', 'pastelaria do bairro', 'pastelaria tradicional', 'casa dos pasteis', 'casa dos pastéis', 'pastelaria caseira', 'pastel na chapa', 'pastel express', 'temaki e pastel', 'pastelaria gourmet'],
    'esfiharias': ['esfiharia', 'esfiharias', 'esfiha', 'esfihas', 'sfiha', 'sfihas', 'esfirra', 'esfirras', 'casa da esfiha', 'casa de esfiha', 'casa das esfihas', 'mundo da esfiha', 'rei da esfiha', 'esfiha aberta', 'esfiha fechada', 'esfiha de carne', 'esfiha de queijo', 'esfiha de frango', 'esfiha doce', 'esfiha sírio-libanesa', 'esfiha siria', 'esfiha síria', 'esfiha libanesa', 'esfiha tradicional', 'esfiha gourmet', 'esfiha artesanal', 'esfiha delivery', 'esfiharia delivery', 'esfiharia express', 'esfiha de festa', 'kibe e esfiha', 'esfiha mini', 'esfiha gigante', 'comida arabe esfiha', 'comida árabe esfiha', 'restaurante árabe esfiha', 'casa árabe esfiha', 'esfiharia tradicional', 'casa do kibe e esfiha'],
    'hot dogs': ['hot dog', 'hotdog', 'hot-dog', 'hot dogs', 'cachorro quente', 'cachorro-quente', 'cachorro quentes', 'casa do dogao', 'casa do dogão', 'dogao', 'dogão', 'dogueria', 'dog house', 'dog gourmet', 'hot dog gourmet', 'hot dog artesanal', 'hot dog americano', 'hot dog prensado', 'mister dog', 'mr dog', 'dog do', 'dogueria gourmet', 'casa do hot dog', 'cachorrao', 'cachorrão', 'hot dog delivery', 'cachorro quente delivery', 'super dog', 'top dog', 'big dog hot dog', 'hot dog express', 'casa do cachorro quente', 'cachorro quente artesanal', 'cachorro quente prensado', 'casa do dog'],
    'food trucks': ['food truck', 'foodtruck', 'food trucks', 'food-truck', 'food park', 'truck food', 'food bike', 'foodbike', 'street food', 'food trailer', 'trailer gastronomico', 'trailer gastronômico', 'comida de rua food truck', 'food truck burger', 'food truck pizza', 'food truck mexicano', 'food truck arabe', 'food truck japones', 'food truck gourmet', 'food truck artesanal', 'food truck eventos', 'food truck bbq', 'food truck churrasco', 'food truck doces', 'food truck sobremesas', 'food truck cafe', 'food truck mediterraneo', 'food truck vegano', 'food truck saudavel', 'food truck cervejaria', 'food truck festival', 'cozinha movel', 'cozinha móvel', 'food truck italiano', 'food truck oriental', 'food truck nordestino'],
    'churrascarias': ['churrascaria', 'churrascarias', 'churrasco', 'churrascaria gaucha', 'churrascaria gaúcha', 'rodizio', 'rodízio', 'rodizio de carnes', 'rodízio de carnes', 'espetaria', 'espeto corrido', 'casa de carnes', 'casa de carne', 'parrilla', 'parrillada', 'churrascaria rodizio', 'churrasco a la carte', 'churrasco à la carte', 'restaurante de carnes', 'steakhouse', 'steak house', 'grill', 'grelhados', 'churrascaria premium', 'churrascaria premium rodizio', 'rancho do churrasco', 'churrasqueira', 'casa do churrasco'],
    'espetarias': ['espetaria', 'espetarias', 'espeto', 'espetos', 'espetinho', 'espetinhos', 'casa do espeto', 'casa do espetinho', 'casa dos espetos', 'mundo do espeto', 'rei do espeto', 'rei do espetinho', 'império do espeto', 'imperio do espeto', 'espeto bar', 'espeto e chopp', 'espetinho gourmet', 'espetinho artesanal', 'espetinho de carne', 'espetinho de frango', 'espetinho de queijo', 'espetinho de coração', 'espetinho de coracao', 'espetinho premium', 'espetinho delivery', 'espetaria delivery', 'espetaria gourmet', 'espetaria premium', 'espetaria express', 'espetaria do bairro', 'espetinho na brasa', 'espeto na brasa', 'churrasquinho', 'casa do churrasquinho', 'churrasquinho de boteco', 'casa do espeto e chopp', 'espetaria e cervejaria', 'casa do espetinho artesanal'],
    'marmitarias': ['marmitaria', 'marmitarias', 'marmita', 'marmitas', 'marmitex', 'quentinha', 'quentinhas', 'casa de marmita', 'casa da marmita', 'mundo da marmita', 'rei da marmita', 'marmita fitness', 'marmita fit', 'marmita congelada', 'marmita saudavel', 'marmita saudável', 'marmita executiva', 'marmita caseira', 'marmita delivery', 'marmita por encomenda', 'marmita do dia', 'marmita semanal', 'marmita kit', 'marmita gourmet', 'marmita low carb', 'marmita vegetariana', 'marmita vegana', 'meal prep', 'comida congelada delivery', 'casa da quentinha', 'quentinha delivery', 'quentinha caseira', 'quentinha executiva', 'marmita pronta', 'marmita refeição', 'marmita refeicao', 'marmita do trabalhador', 'marmitaria fit', 'casa de quentinhas', 'marmitex delivery'],
    'rotisseries': ['rotisserie', 'rotisseries', 'rotisseria', 'rotisserias', 'frango assado', 'frangos assados', 'casa do frango assado', 'casa de frango assado', 'frangaria', 'frangarias', 'casa do frango', 'frango na brasa', 'frango caipira assado', 'frango passarinho', 'frango a passarinho', 'frango à passarinho', 'rei do frango', 'mundo do frango', 'império do frango', 'assados', 'casa de assados', 'galetaria', 'galeto', 'galetos', 'galeteria', 'casa do galeto', 'galeto al primo canto', 'rotisserie gourmet', 'rotisserie premium', 'rotisserie delivery', 'frango assado delivery', 'casa do frango express', 'frango express', 'frango assado e batatas', 'frango com farofa', 'rotisserie italiana', 'rotisserie tradicional', 'rotisserie portuguesa'],
    'restaurantes japoneses': ['restaurante japones', 'restaurante japonês', 'restaurantes japoneses', 'comida japonesa', 'culinaria japonesa', 'culinária japonesa', 'cozinha japonesa', 'gastronomia japonesa', 'sushi', 'sushi bar', 'sushi house', 'sushiman', 'sashimi', 'temaki', 'temakeria', 'sukiyaki', 'yakisoba', 'yakitori', 'tepanyaki', 'teppanyaki', 'lamen', 'ramen', 'ramen house', 'casa do sushi', 'casa do temaki', 'mundo do sushi', 'rei do sushi', 'império do sushi', 'imperio do sushi', 'restaurante japa', 'japa restaurante', 'japones gourmet', 'japonês gourmet', 'japones delivery', 'japonês delivery', 'sushi delivery', 'sushi premium', 'sushi gourmet', 'sushi nikkei', 'restaurante nikkei', 'culinaria nikkei', 'casa japonesa', 'sushi to go'],
    'sushi bars': ['sushi', 'sushi bar', 'sushi bars', 'sushiman', 'sushi house', 'sushi shop', 'sushi lounge', 'sushi club', 'sushi premium', 'sushi gourmet', 'sushi delivery', 'sushi express', 'sushi to go', 'sushi roll', 'sushi rolls', 'sashimi', 'sashimi bar', 'temaki', 'temakeria', 'sushi e temaki', 'temaki e sushi', 'sushi nikkei', 'casa do sushi', 'mundo do sushi', 'rei do sushi', 'império do sushi', 'imperio do sushi', 'sushi master', 'sushi premium delivery', 'all you can eat sushi', 'rodizio japones', 'rodízio japonês', 'rodizio sushi', 'rodízio sushi', 'sushi 24h', 'sushi night', 'casa de sushi', 'sushi point', 'sushi spot', 'sushi cafe', 'sushi café', 'sushi e ramen', 'sushi gourmet premium'],
    'restaurantes chineses': ['restaurante chines', 'restaurante chinês', 'restaurantes chineses', 'comida chinesa', 'culinaria chinesa', 'culinária chinesa', 'cozinha chinesa', 'gastronomia chinesa', 'china in box', 'china in', 'casa china', 'casa do china', 'china town', 'chinatown', 'wok chines', 'wok chinês', 'wok bar', 'casa wok', 'mundo wok', 'restaurante wok', 'pato pequim', 'pato a pequim', 'pato à pequim', 'yakisoba chines', 'yakisoba chinês', 'casa do yakisoba', 'yakisoba delivery', 'yakisoba express', 'rolinho primavera', 'pastel chines', 'pastel chinês', 'frango xadrez', 'arroz chau-chau', 'restaurante chines delivery', 'restaurante chinês delivery', 'comida chinesa delivery', 'culinaria oriental chinesa', 'oriental chines', 'oriental chinês', 'restaurante asiatico chines'],
    'restaurantes italianos': ['restaurante italiano', 'restaurantes italianos', 'cantina italiana', 'cantinas italianas', 'trattoria', 'trattorias', 'osteria', 'ristorante', 'ristorante italiano', 'comida italiana', 'culinaria italiana', 'culinária italiana', 'cozinha italiana', 'gastronomia italiana', 'massas italianas', 'casa de massas italiana', 'pasta italiana', 'casa do macarrao', 'casa do macarrão', 'restaurante de massas italiano', 'cantina italiana tradicional', 'casa italiana', 'mundo italiano', 'rei das massas', 'casa da pasta', 'lasanha italiana', 'casa da lasanha', 'restaurante italiano gourmet', 'restaurante italiano premium', 'restaurante italiano delivery', 'cantina família italiana', 'cantina familia italiana', 'sicilia restaurante', 'sicília restaurante', 'restaurante toscano', 'cantina toscana', 'cantina romana', 'cucina italiana', 'casa europeia italiana', 'restaurante mediterraneo italiano'],
    'restaurantes mexicanos': ['restaurante mexicano', 'restaurantes mexicanos', 'comida mexicana', 'culinaria mexicana', 'culinária mexicana', 'cozinha mexicana', 'gastronomia mexicana', 'taqueria', 'taquerias', 'casa do taco', 'casa de tacos', 'mundo do taco', 'rei do taco', 'tacos mexicanos', 'burrito', 'burritos', 'casa do burrito', 'burritos mexicanos', 'casa do nacho', 'nachos mexicanos', 'casa da fajita', 'fajita mexicana', 'fajitas mexicanas', 'quesadilla', 'quesadillas', 'casa da quesadilla', 'tortilla mexicana', 'cantina mexicana', 'casa mexicana', 'restaurante tex mex', 'tex mex', 'tex-mex', 'casa tex mex', 'restaurante mexicano gourmet', 'mexicano delivery', 'comida mexicana delivery', 'restaurante mexicano premium', 'restaurante autêntico mexicano', 'culinaria latina mexicana', 'mexican food', 'mexican restaurant'],
    'restaurantes árabes': ['restaurante arabe', 'restaurante árabe', 'restaurantes arabes', 'restaurantes árabes', 'comida arabe', 'comida árabe', 'culinaria arabe', 'culinária árabe', 'cozinha arabe', 'cozinha árabe', 'gastronomia arabe', 'restaurante libanes', 'restaurante libanês', 'comida libanesa', 'culinaria libanesa', 'restaurante sirio', 'restaurante sírio', 'comida siria', 'comida síria', 'restaurante sirio libanes', 'comida sirio libanesa', 'esfiha', 'esfiharia', 'shawarma', 'shawarmas', 'casa do shawarma', 'kebab', 'kebabs', 'casa do kebab', 'falafel', 'casa do falafel', 'kibe', 'kibes', 'casa do kibe', 'tabule', 'tabule arabe', 'homus', 'hommus', 'baba ganoush', 'restaurante árabe gourmet', 'restaurante árabe premium', 'arabe delivery', 'comida árabe delivery', 'restaurante mediterraneo arabe', 'restaurante mediterrâneo árabe', 'casa árabe tradicional'],
    'restaurantes veganos': ['restaurante vegano', 'restaurantes veganos', 'comida vegana', 'vegan restaurant', 'vegan food', 'cozinha vegana', 'culinaria vegana', 'culinária vegana', 'gastronomia vegana', 'restaurante plant based', 'plant based restaurant', 'restaurante 100% vegetal', 'restaurante 100 vegetal', 'casa vegana', 'cantina vegana', 'bistro vegano', 'bistrô vegano', 'lanchonete vegana', 'hamburgueria vegana', 'pizzaria vegana', 'doceria vegana', 'sorveteria vegana', 'padaria vegana', 'confeitaria vegana', 'restaurante sem ingredientes animais', 'cozinha plant based', 'comida plant based', 'restaurante natural vegano', 'comida vegetal', 'bowl vegano', 'restaurante vegano delivery', 'restaurante orgânico vegano', 'cafe vegano', 'café vegano', 'food vegan', 'comida 100% vegetal'],
    'restaurantes vegetarianos': ['restaurante vegetariano', 'restaurantes vegetarianos', 'comida vegetariana', 'culinaria vegetariana', 'culinária vegetariana', 'cozinha vegetariana', 'gastronomia vegetariana', 'vegetariano restaurante', 'restaurante natural', 'restaurante naturalista', 'comida natural', 'casa natural', 'comida sem carne', 'restaurante sem carne', 'veggie restaurante', 'veggie food', 'casa veggie', 'restaurante veggie', 'alimentacao vegetariana', 'alimentação vegetariana', 'restaurante ovolactovegetariano', 'casa ovolactovegetariana', 'restaurante lacto-vegetariano', 'casa vegetariana', 'mundo vegetariano', 'rei do vegetariano', 'restaurante vegetariano delivery', 'comida vegetariana delivery', 'restaurante vegetariano gourmet', 'cantina vegetariana', 'bistro vegetariano', 'bistrô vegetariano', 'restaurante saudavel vegetariano', 'restaurante saudável vegetariano', 'restaurante orgânico vegetariano', 'restaurante organico vegetariano', 'restaurante integral', 'casa do natural vegetariano', 'restaurante macrobiotico'],
    'restaurantes fit': ['restaurante fit', 'restaurantes fit', 'comida fit', 'comida fitness', 'alimentacao saudavel', 'alimentação saudável', 'fit food', 'food fit', 'fitness food', 'restaurante fitness', 'restaurantes fitness', 'comida saudavel', 'comida saudável', 'cozinha fit', 'cozinha fitness', 'casa fit', 'casa fitness', 'mundo fit', 'rei do fit', 'fit gourmet', 'fit premium', 'fit delivery', 'fit express', 'restaurante saudavel', 'restaurante saudável', 'comida funcional', 'restaurante funcional', 'comida low carb', 'restaurante low carb', 'restaurante zero', 'restaurante zero carbo', 'restaurante zero açucar', 'comida proteica', 'restaurante proteico', 'restaurante natural fit', 'meal prep fit', 'marmita fit fit', 'bowl fit', 'casa do bowl fit', 'restaurante atleta', 'restaurante esportista'],
    'restaurantes self-service': ['self service', 'self-service', 'selfservice', 'restaurante self service', 'restaurante self-service', 'restaurante por quilo', 'por quilo', 'por kilo', 'comida por quilo', 'comida no quilo', 'restaurante a quilo', 'restaurante à quilo', 'restaurante a kilo', 'buffet livre', 'buffet a quilo', 'buffet à quilo', 'buffet por quilo', 'buffet self service', 'restaurante buffet self', 'self service almoco', 'self service almoço', 'restaurante self executivo', 'self service executivo', 'restaurante a peso', 'restaurante por peso', 'comida a quilo', 'comida à quilo', 'restaurante self com churrasco', 'self service com churrasco', 'restaurante por quilo executivo', 'self service caseiro', 'restaurante por quilo caseiro', 'self service popular', 'restaurante self popular'],
    'restaurantes orientais': ['restaurante oriental', 'restaurantes orientais', 'comida oriental', 'culinaria oriental', 'culinária oriental', 'cozinha oriental', 'gastronomia oriental', 'oriental restaurante', 'oriental food', 'asian food', 'asian restaurant', 'comida asiatica', 'comida asiática', 'culinaria asiatica', 'culinária asiática', 'cozinha asiatica', 'cozinha asiática', 'restaurante asiatico', 'restaurante asiático', 'restaurantes asiáticos', 'restaurantes asiaticos', 'casa oriental', 'mundo oriental', 'rei do oriental', 'pan asian', 'pan-asian', 'cozinha pan asiatica', 'wok oriental', 'wok bar oriental', 'casa wok oriental', 'restaurante wok', 'wok express', 'restaurante japones e chines', 'restaurante japonês e chinês', 'restaurante oriental delivery', 'oriental delivery', 'oriental gourmet', 'restaurante oriental premium', 'comida oriental delivery', 'casa asiatica', 'casa asiática'],
    'restaurantes indianos': ['restaurante indiano', 'restaurantes indianos', 'comida indiana', 'culinaria indiana', 'culinária indiana', 'cozinha indiana', 'gastronomia indiana', 'casa indiana', 'mundo indiano', 'curry', 'curry house', 'casa do curry', 'curry indiano', 'caril', 'caril indiano', 'tandoori', 'casa tandoori', 'frango tandoori', 'tikka masala', 'chicken tikka', 'masala', 'biryani', 'biriani', 'naan', 'pão indiano', 'pao indiano', 'samosa', 'samosas', 'chai', 'restaurante hindi', 'restaurante hindu', 'comida hindu', 'restaurante indiano vegetariano', 'restaurante indiano vegano', 'cozinha do norte da india', 'cozinha do sul da índia', 'restaurante indiano gourmet', 'indiano premium', 'indiano delivery', 'comida indiana delivery', 'restaurante indiano tradicional', 'casa do curry indiano', 'restaurante asiatico indiano'],
    'restaurantes tailandeses': ['restaurante tailandes', 'restaurante tailandês', 'restaurantes tailandeses', 'comida tailandesa', 'culinaria tailandesa', 'culinária tailandesa', 'cozinha tailandesa', 'gastronomia tailandesa', 'thai', 'thai food', 'thai restaurant', 'casa thai', 'casa do thai', 'mundo thai', 'rei do thai', 'pad thai', 'casa do pad thai', 'curry thai', 'curry tailandês', 'curry tailandes', 'green curry', 'red curry', 'tom yum', 'tom kha', 'satay', 'spring rolls thai', 'rolinho primavera thai', 'massaman', 'casa tailandesa', 'restaurante thai gourmet', 'thai delivery', 'comida tailandesa delivery', 'thai premium', 'thai express', 'restaurante tailandes tradicional', 'restaurante tailandês autêntico', 'thai bar', 'thai noodle', 'noodle thai', 'tailandia restaurante', 'tailândia restaurante'],
    'restaurantes coreanos': ['restaurante coreano', 'restaurantes coreanos', 'comida coreana', 'culinaria coreana', 'culinária coreana', 'cozinha coreana', 'gastronomia coreana', 'coreano restaurante', 'coreano food', 'korean food', 'korean restaurant', 'k-food', 'k food', 'kfood', 'casa coreana', 'mundo coreano', 'rei do coreano', 'restaurante k-food', 'korean bbq', 'bbq coreano', 'churrasco coreano', 'casa do bbq coreano', 'kimchi', 'casa do kimchi', 'bibimbap', 'casa do bibimbap', 'bulgogi', 'casa do bulgogi', 'tteokbokki', 'gimbap', 'kimbap', 'banchan', 'k-pop restaurante', 'restaurante coreia', 'restaurante coréia', 'casa coreia do sul', 'restaurante coreano gourmet', 'coreano delivery', 'comida coreana delivery', 'coreano premium', 'restaurante asiatico coreano', 'casa coreia tradicional'],
    'restaurantes peruanos': ['restaurante peruano', 'restaurantes peruanos', 'comida peruana', 'culinaria peruana', 'culinária peruana', 'cozinha peruana', 'gastronomia peruana', 'casa peruana', 'mundo peruano', 'rei do peruano', 'ceviche', 'cebiche', 'casa do ceviche', 'cevicheria', 'cevicherias', 'casa cevicheria', 'casa do cebiche', 'tiradito', 'lomo saltado', 'casa do lomo saltado', 'aji de gallina', 'ají de gallina', 'causa peruana', 'casa da causa peruana', 'pisco sour', 'casa pisco', 'cuzco restaurante', 'lima restaurante', 'restaurante peru', 'restaurante peruano gourmet', 'peruano delivery', 'comida peruana delivery', 'peruano premium', 'restaurante latino peruano', 'restaurante andino', 'cozinha andina', 'restaurante peruano nikkei', 'culinaria nikkei peruana', 'casa nikkei peru'],
    'restaurantes portugueses': ['restaurante portugues', 'restaurante português', 'restaurantes portugueses', 'comida portuguesa', 'culinaria portuguesa', 'culinária portuguesa', 'cozinha portuguesa', 'gastronomia portuguesa', 'casa portuguesa', 'mundo portugues', 'mundo português', 'rei do português', 'bacalhau', 'casa do bacalhau', 'rei do bacalhau', 'casa de bacalhau', 'bacalhoaria', 'bacalhauzinho', 'bacalhau a bras', 'bacalhau à brás', 'bacalhau lagareiro', 'bacalhau gomes de sa', 'pasteis de bacalhau', 'pastéis de bacalhau', 'francesinha', 'casa da francesinha', 'caldo verde', 'casa do caldo verde', 'arroz de pato', 'cozido portugues', 'cozido à portuguesa', 'restaurante portugues gourmet', 'portugues delivery', 'comida portuguesa delivery', 'restaurante portugal', 'casa de portugal', 'casa lusitana', 'restaurante luso', 'restaurante luso brasileiro', 'tasca portuguesa', 'casa tasca', 'casa minhota'],
    'restaurantes de frutos do mar': ['frutos do mar', 'restaurante de frutos do mar', 'restaurantes de frutos do mar', 'casa de frutos do mar', 'mundo dos frutos do mar', 'rei dos frutos do mar', 'marisqueira', 'marisqueiras', 'casa de mariscos', 'mariscos', 'pescado', 'pescaria', 'casa do pescado', 'restaurante de pescados', 'casa do peixe', 'restaurante de peixe', 'restaurante de peixes', 'peixaria restaurante', 'casa de peixe e marisco', 'camarao', 'camarão', 'casa do camarão', 'restaurante de camarão', 'lagosta', 'casa da lagosta', 'siri', 'casa do siri', 'casquinha de siri', 'ostras', 'casa das ostras', 'paella', 'casa da paella', 'restaurante mediterraneo frutos do mar', 'caldeirada', 'casa da caldeirada', 'moqueca', 'casa da moqueca', 'restaurante litoral', 'casa do litoral', 'restaurante praiano', 'casa praiana', 'restaurante de beira mar'],
    'restaurantes por quilo': ['restaurante por quilo', 'restaurantes por quilo', 'por quilo', 'por kilo', 'comida por quilo', 'comida por kilo', 'comida no quilo', 'restaurante a quilo', 'restaurante à quilo', 'restaurante a kilo', 'restaurante à kilo', 'self service', 'self-service', 'selfservice', 'restaurante self service', 'restaurante self-service', 'buffet por quilo', 'buffet a quilo', 'buffet à quilo', 'buffet livre', 'buffet self service', 'restaurante buffet self', 'self service almoco', 'self service almoço', 'self service executivo', 'restaurante self executivo', 'restaurante a peso', 'restaurante por peso', 'comida a quilo', 'comida à quilo', 'restaurante self com churrasco', 'self service com churrasco', 'restaurante por quilo executivo', 'self service caseiro', 'restaurante por quilo caseiro', 'self service popular', 'restaurante self popular', 'restaurante por quilo do bairro', 'self service do bairro', 'casa do quilo', 'mundo do quilo'],
    'restaurantes de comida baiana': ['comida baiana', 'restaurante baiano', 'restaurantes baianos', 'restaurante de comida baiana', 'culinaria baiana', 'culinária baiana', 'cozinha baiana', 'gastronomia baiana', 'casa baiana', 'mundo baiano', 'rei do baiano', 'restaurante bahia', 'casa da bahia', 'acaraje', 'acarajé', 'casa do acarajé', 'casa do acaraje', 'mundo do acaraje', 'rei do acarajé', 'tabuleiro da baiana', 'tabuleiro baiano', 'moqueca baiana', 'casa da moqueca baiana', 'vatapá', 'vatapa', 'casa do vatapá', 'caruru', 'casa do caruru', 'bobó de camarão', 'bobo de camarao', 'casa do bobó', 'xinxim de galinha', 'casa do xinxim', 'comida afro brasileira', 'cozinha afro baiana', 'restaurante afro baiano', 'casa de comida baiana', 'restaurante baiano gourmet', 'baiano delivery', 'comida baiana delivery', 'restaurante salvador'],
    'restaurantes de comida mineira': ['comida mineira', 'restaurante mineiro', 'restaurantes mineiros', 'restaurante de comida mineira', 'culinaria mineira', 'culinária mineira', 'cozinha mineira', 'gastronomia mineira', 'comida de minas', 'casa mineira', 'mundo mineiro', 'rei do mineiro', 'mineiro restaurante', 'fogao mineiro', 'fogão mineiro', 'fogao a lenha mineiro', 'fogão a lenha', 'comida caseira mineira', 'casa de comida mineira', 'casa minas gerais', 'restaurante minas gerais', 'feijao tropeiro', 'feijão tropeiro', 'casa do feijão tropeiro', 'tutu de feijão', 'tutu de feijao', 'frango com quiabo', 'casa do frango com quiabo', 'pão de queijo mineiro', 'pao de queijo mineiro', 'casa do pão de queijo', 'doce de leite mineiro', 'queijo minas', 'restaurante mineiro tradicional', 'mineiro delivery', 'comida mineira delivery', 'restaurante caseiro mineiro', 'casa do mineiro', 'restaurante interior minas'],
    'restaurantes de comida nordestina': ['comida nordestina', 'restaurante nordestino', 'restaurantes nordestinos', 'restaurante de comida nordestina', 'culinaria nordestina', 'culinária nordestina', 'cozinha nordestina', 'gastronomia nordestina', 'cozinha regional nordeste', 'comida regional nordeste', 'culinaria regional nordestina', 'casa nordestina', 'mundo nordestino', 'rei do nordestino', 'nordestino restaurante', 'casa do nordeste', 'restaurante nordeste', 'carne de sol', 'casa da carne de sol', 'carne seca', 'casa da carne seca', 'baiao de dois', 'baião de dois', 'casa do baião', 'paçoca de carne', 'pacoca de carne seca', 'casa do paçoca', 'tapioca nordestina', 'tapiocaria nordestina', 'cuscuz nordestino', 'casa do cuscuz', 'rabada nordestina', 'mocoto nordestino', 'mocotó nordestino', 'casa do mocotó', 'arrumadinho', 'restaurante nordestino tradicional', 'nordestino delivery', 'comida nordestina delivery', 'forrozeria', 'casa do forró restaurante', 'restaurante sertanejo nordeste'],
    'restaurantes de comida gaúcha': ['comida gaucha', 'comida gaúcha', 'restaurante gaucho', 'restaurante gaúcho', 'restaurantes gauchos', 'restaurantes gaúchos', 'restaurante de comida gaucha', 'culinaria gaucha', 'culinária gaúcha', 'cozinha gaucha', 'cozinha gaúcha', 'gastronomia gaucha', 'gastronomia gaúcha', 'culinaria sulista', 'culinária sulista', 'cozinha sulista', 'casa gaucha', 'casa gaúcha', 'mundo gaucho', 'mundo gaúcho', 'rei do gaucho', 'rei do gaúcho', 'gaucho restaurante', 'gaúcho restaurante', 'churrasco gaucho', 'churrasco gaúcho', 'churrascaria gaucha', 'churrascaria gaúcha', 'casa do churrasco gaucho', 'casa do galeto', 'galeteria gaucha', 'arroz carreteiro', 'casa do arroz carreteiro', 'carreteiro gaucho', 'matambre', 'casa do matambre', 'costela fogo de chao', 'costela no fogo de chão', 'fogo de chão restaurante', 'casa do chimarrao', 'chimarrão restaurante', 'tradicao gaucha restaurante', 'cozinha pampa', 'restaurante rio grande do sul', 'casa do gaudério'],
    'marisquerias': ['marisqueria', 'marisquerias', 'mariscos', 'frutos do mar', 'casa de mariscos', 'casa do marisco', 'marisco', 'restaurante de mariscos', 'restaurante de frutos do mar', 'casa de frutos do mar', 'mariscaria', 'marisqueria gourmet', 'marisqueria tradicional', 'mariscos e camaroes', 'mariscos e camarões', 'camarao e mariscos', 'camarão e mariscos', 'mariscos frescos', 'mariscos e ostras', 'restaurante de ostras', 'casa do camarao', 'casa do camarão', 'restaurante de camarao', 'casa do peixe e marisco', 'mariscaria gourmet', 'casa de mariscos e camaroes', 'paella', 'restaurante de paella', 'siri e camarao', 'siri e camarão', 'casquinha de siri', 'mariscos premium', 'litoral mariscos'],
    'temakerias': ['temakeria', 'temakerias', 'temaki', 'temakis', 'casa do temaki', 'casa de temaki', 'temaki house', 'temakeria japonesa', 'temaki delivery', 'temakeria delivery', 'temakeria express', 'temakeria gourmet', 'temaki gourmet', 'temakeria oriental', 'sushi e temaki', 'temaki e sushi', 'mundo do temaki', 'rei do temaki', 'imperio do temaki', 'império do temaki', 'temaki bar', 'temaki lounge', 'temakeria premium', 'temakeria saudavel', 'temakeria saudável', 'temakeria fit', 'temaki fit', 'temaki tradicional', 'temakeria tradicional', 'temakeria japa', 'casa de sushi e temaki', 'temaki nikkei', 'temakeria nikkei', 'sushi temaki', 'temaki especial'],
    'cozinhas industriais': ['cozinha industrial', 'cozinhas industriais', 'refeicao coletiva', 'refeição coletiva', 'servico de alimentacao coletiva', 'serviço de alimentação coletiva', 'catering', 'catering corporativo', 'empresa de refeicoes', 'empresa de refeições', 'fornecedor de refeicoes', 'fornecedor de refeições', 'refeitorio industrial', 'refeitório industrial', 'cozinha hospitalar', 'cozinha escolar', 'cozinha terceirizada', 'alimentacao corporativa', 'alimentação corporativa', 'refeicoes industriais', 'refeições industriais', 'marmita industrial', 'marmitex industrial', 'refeicoes coletivas', 'refeições coletivas', 'copeiragem industrial', 'operadora de cozinhas', 'operadora de refeicoes', 'quentinha industrial', 'gastronomia industrial', 'restaurante industrial', 'restaurantes industriais', 'servico de bandejas', 'serviço de bandejas', 'linha quente industrial', 'transporte de refeicoes', 'transporte de refeições', 'pdq cozinha', 'sodexo', 'gr sa', 'grande cozinha', 'equipamento de cozinha industrial'],
    'quentinhas e marmitas': ['quentinha', 'quentinhas', 'marmita', 'marmitas', 'marmitex', 'marmitaria', 'marmitarias', 'casa de marmita', 'marmita fitness', 'marmita congelada', 'marmita saudavel', 'marmita saudável', 'marmita executiva', 'marmita caseira', 'marmita delivery', 'marmita por encomenda', 'quentinha delivery', 'quentinha caseira', 'quentinha executiva', 'quentinha do dia', 'casa da marmita', 'casa da quentinha', 'mundo da marmita', 'marmitaria fit', 'marmita fit', 'marmita low carb', 'marmita vegetariana', 'marmita vegana', 'marmita gourmet', 'marmita refeicao', 'marmita refeição', 'marmita pronta', 'marmita semanal', 'marmita kit semanal', 'meal prep', 'comida congelada delivery', 'marmita do trabalhador'],
    'casas de massas': ['casa de massas', 'casa das massas', 'casas de massa', 'casa de pasta', 'casa do macarrão', 'casa do macarrao', 'mundo das massas', 'rei das massas', 'império das massas', 'imperio das massas', 'massas', 'macarrao', 'macarrão', 'macarronaria', 'macarronarias', 'pasta', 'pastas', 'pasta house', 'pasta italiana', 'casa da pasta', 'restaurante de massas', 'restaurante de pasta', 'casa de massas frescas', 'massas frescas', 'massas artesanais', 'casa massas artesanais', 'massas caseiras', 'massas italianas', 'casa lasanha', 'casa da lasanha', 'lasanharia', 'casa do nhoque', 'nhoqueria', 'massa fresca', 'fabrica de massas', 'fábrica de massas', 'casa do espaguete', 'casa do penne', 'casa do ravioli', 'casa do canelone', 'casa de massas premium', 'massas gourmet', 'casa massas delivery'],
    'casas de feijoada': ['feijoada', 'casa de feijoada', 'feijoadas', 'casa da feijoada', 'restaurante de feijoada', 'feijoada completa', 'feijoada tradicional', 'feijoada gourmet', 'feijoada premium', 'feijoada brasileira', 'feijoada do chef', 'rei da feijoada', 'mundo da feijoada', 'imperio da feijoada', 'império da feijoada', 'feijoada de sabado', 'feijoada de sábado', 'feijoada caseira', 'feijoada artesanal', 'feijoada delivery', 'feijoada self service', 'feijoada e samba', 'feijoada do bar', 'casa da feijoada tradicional', 'feijoada quilo', 'restaurante feijoada', 'casa do feijao tropeiro', 'feijao tropeiro', 'feijão tropeiro', 'feijoada cozida', 'feijoada light', 'casa da feijoada brasileira'],
    'casas de fondue': ['casa de fondue', 'fondue', 'fondues', 'fonduerias', 'fonduria', 'restaurante de fondue', 'casa do fondue', 'fondue de queijo', 'fondue de chocolate', 'fondue de carne', 'fondue suico', 'fondue suíço', 'fondue tradicional', 'fondue gourmet', 'fondue premium', 'rodizio de fondue', 'rodízio de fondue', 'fondue a la carte', 'casa do queijo derretido', 'casa fondue serra', 'fondue para casais', 'fondue romantico', 'fondue romântico', 'fondue chocolate belga', 'fondue chef', 'imperio do fondue', 'império do fondue', 'mundo do fondue', 'fondue suica tradicional', 'fondue suíça tradicional', 'casa europeia fondue', 'fondue artesanal'],
    'catering': ['catering', 'caterings', 'catering corporativo', 'catering empresarial', 'catering para eventos', 'catering de eventos', 'catering casamento', 'catering aniversario', 'catering aniversário', 'catering festas', 'empresa de catering', 'servico de catering', 'serviço de catering', 'buffet', 'buffets', 'buffet corporativo', 'buffet empresarial', 'buffet de festas', 'buffet de eventos', 'buffet de casamento', 'buffet a domicilio', 'buffet à domicílio', 'buffet em domicilio', 'casa de buffet', 'casa de festas buffet', 'servico de alimentacao', 'serviço de alimentação', 'servico de alimentacao para eventos', 'refeicao coletiva', 'refeição coletiva', 'fornecedor de refeições', 'fornecimento de refeições', 'coffee break', 'coffee break corporativo', 'casa de coffee break', 'finger food', 'casa de finger food', 'cocktail party', 'casa de coquetel', 'casa de canapes', 'canapés gourmet', 'casa do brunch', 'brunch corporativo', 'casa de eventos gastronomicos', 'gastronomia para eventos'],

    // ===== PADARIAS E CONFEITARIAS =====
    // Padarias e confeitarias são praticamente a mesma coisa - termos compartilhados
    'padarias': ['padaria', 'casa de pães', 'casa do pão', 'confeitaria', 'bakery', 'padoca', 'panetteria', 'panetaria', 'boulangerie', 'pão artesanal', 'pão caseiro', 'forno de pão', 'forneria', 'padaria e confeitaria', 'padaria artesanal', 'pao quentinho', 'pão quentinho', 'padaria gourmet', 'padaria do bairro'],
    'panificadoras': ['panificadora', 'panificadoras', 'padaria', 'padarias', 'panificacao', 'panificação', 'panificio', 'panifício', 'panifícios', 'panificadora artesanal', 'panificadora industrial', 'panificadora gourmet', 'panificadora premium', 'panificadora delivery', 'casa de pães', 'casa do pão', 'forno de pão', 'forneria', 'forneria artesanal', 'panetteria', 'panetaria', 'boulangerie', 'panificadora boulangerie', 'panificadora e confeitaria', 'panificio padaria', 'panificadora do bairro', 'panificadora 24 horas', 'panificadora 24h', 'pão artesanal', 'pão caseiro', 'pao quentinho', 'pão quentinho', 'pão francês', 'pao frances', 'pao integral', 'pão integral', 'fabrica de pao', 'fábrica de pão', 'fabrica de paes', 'fábrica de pães', 'panificadora industrial fornecedora', 'panificadora gourmet artesanal', 'panificadora cafeteria', 'panificadora bistrô'],
    'confeitarias': ['confeitaria', 'confeitarias', 'bolos', 'cake', 'patisserie', 'padaria', 'panificadora', 'doces', 'tortas', 'bolo artesanal', 'cake shop', 'confeitaria fina', 'confeitaria artesanal', 'confeitaria boutique', 'confeitaria de luxo', 'docinhos para festa', 'docinhos finos', 'brigaderia', 'brigadeiros gourmet', 'loja de bolos', 'loja de tortas', 'bolo no pote', 'naked cake', 'cake design', 'cupcake', 'cupcakes', 'macarons', 'macaron', 'confeitaria francesa', 'confeitaria gourmet', 'confeitaria infantil', 'bolo de aniversario', 'bolo de casamento', 'confeitaria para festas', 'salgados e doces', 'doceria confeitaria', 'encomenda de bolos', 'sobremesas finas', 'confeitaria sem gluten', 'confeitaria sem lactose', 'confeitaria fitness', 'confeitaria vegana', 'escola de confeitaria'],
    'docerias': ['doceria', 'docerias', 'doces', 'doces finos', 'doces artesanais', 'casa de doces', 'casa do doce', 'mundo dos doces', 'rei dos doces', 'império dos doces', 'imperio dos doces', 'brigaderia', 'brigaderias', 'casa do brigadeiro', 'brigadeiro', 'brigadeiros', 'brigadeiro gourmet', 'brigadeiros gourmet', 'casa do brigadeiro gourmet', 'docinhos', 'docinhos para festa', 'docinhos finos', 'casa dos docinhos', 'bombons', 'bombonieres', 'bomboneria', 'casa do bombom', 'candy', 'candy shop', 'candy bar', 'sweet shop', 'doces para festa', 'doceria para festas', 'casa de festa doces', 'doceria boutique', 'doceria gourmet', 'doceria artesanal', 'doceria fina', 'casa do bem casado', 'bem casado', 'mesa de doces', 'doces casamento', 'doces aniversario', 'casa de doces de festa', 'doceria sem lactose', 'doceria sem gluten', 'doceria fitness', 'doceria diet', 'doceria vegana'],
    'chocolaterias': ['chocolateria', 'chocolaterias', 'chocolate', 'chocolates', 'chocolate artesanal', 'chocolates artesanais', 'casa do chocolate', 'casa de chocolates', 'mundo do chocolate', 'rei do chocolate', 'império do chocolate', 'imperio do chocolate', 'cacau', 'casa do cacau', 'cacau show', 'kopenhagen', 'brasil cacau', 'brasil cacau chocolate', 'lugano chocolates', 'fabrica de chocolate', 'fábrica de chocolate', 'fabrica de chocolates', 'fábrica de chocolates', 'bombons', 'bombons artesanais', 'bombons finos', 'casa do bombom', 'bombonieres', 'trufas', 'casa das trufas', 'trufas artesanais', 'trufas gourmet', 'pascoa chocolate', 'páscoa chocolate', 'ovos de pascoa', 'ovos de páscoa', 'casa dos ovos de páscoa', 'chocolate belga', 'casa chocolate belga', 'chocolate suico', 'chocolate suíço', 'chocolate gourmet', 'chocolate premium', 'chocolate puro', 'chocolate amargo', 'chocolate ao leite', 'chocolate branco', 'chocolate diet', 'chocolate sem açucar', 'chocolate vegano', 'chocolate sem lactose', 'chocolate sem glúten'],
    'pâtisseries': ['patisserie', 'pâtisserie', 'patisseries', 'doces finos', 'confeitaria fina', 'confeitaria francesa', 'confeitaria boutique', 'doceria francesa', 'patisserie francesa', 'patisserie boutique', 'patisserie gourmet', 'casa de doces finos', 'doceria fina', 'macarons', 'macaron', 'confeitaria de luxo', 'sobremesas francesas', 'sobremesas finas', 'eclair', 'eclairs', 'mille feuille', 'mil folhas', 'opera cake', 'tarte tatin', 'profiteroles', 'choux a la creme', 'choux à la crème', 'patisserie artesanal', 'casa francesa de doces', 'casa de macarons', 'mundo dos doces finos', 'doceria de alto padrão', 'patisserie premium'],

    // ===== SORVETERIAS E BEBIDAS GELADAS =====
    'sorveterias': ['sorveteria', 'sorveterias', 'sorvete', 'sorvetes', 'sorvete artesanal', 'sorveteria artesanal', 'sorvete italiano', 'sorvete cremoso', 'casa do sorvete', 'casa de sorvetes', 'mundo do sorvete', 'rei do sorvete', 'império do sorvete', 'imperio do sorvete', 'gelato', 'gelatos', 'gelato italiano', 'gelataria', 'gelaterias', 'gelateria artesanal', 'casa do gelato', 'picole', 'picolé', 'picoles', 'picolés', 'casa do picolé', 'picoleria', 'picolerias', 'casa de picolés', 'picole artesanal', 'picolé artesanal', 'sorbet', 'sorbeto', 'sorbetto', 'casa do sorbet', 'milkshake', 'milk shake', 'casa do milkshake', 'casa do shake', 'sundae', 'banana split', 'sorvete delivery', 'sorveteria delivery', 'sorveteria gourmet', 'sorveteria premium', 'sorveteria boutique', 'sorvete sem lactose', 'sorvete diet', 'sorvete fit', 'sorvete vegano', 'iogurteria', 'frozen yogurt', 'casa do frozen'],
    'gelatarias': ['gelataria', 'gelaterias', 'gelateria', 'gelato', 'gelatos', 'gelato artesanal', 'gelateria artesanal', 'sorvete artesanal italiano', 'gelato italiano', 'casa do gelato', 'casa de gelato', 'gelataria italiana', 'sorbet artesanal', 'sorbetto', 'sorbeto', 'gelato natural', 'gelataria natural', 'gelato premium', 'gelato gourmet', 'gelataria gourmet', 'gelataria boutique', 'mundo do gelato', 'gelato cafe', 'gelato café', 'gelato e cafe', 'gelataria delivery', 'gelato delivery', 'gelataria artesanale', 'gelato artesanale', 'gelato fresco', 'gelataria fresca', 'gelato pistache', 'gelato chocolate belga', 'gelato sem lactose', 'gelataria fit', 'gelato fit', 'gelataria zero açucar', 'sorvete italiano artesanal'],
    'açaiterias': ['acai', 'açaí', 'acaí', 'açai', 'acaiteria', 'açaiteria', 'acaiterias', 'açaiterias', 'clube do acai', 'central do acai', 'the best acai', 'so acai', 'só açaí', 'point do acai', 'ponto do acai', 'estacao do acai', 'estação do açaí', 'casa do acai', 'casa do açaí', 'casa de acai', 'mundo do acai', 'mundo do açaí', 'planeta acai', 'imperio do acai', 'império do açaí', 'rei do acai', 'rei do açaí', 'oh my acai', 'acai concept', 'açaí concept', 'acai express', 'açaí express', 'acai gourmet', 'açaí gourmet', 'acai premium', 'açaí premium', 'acai bowl', 'açaí bowl', 'acai delivery', 'açaí delivery', 'acai cremoso', 'açaí cremoso', 'acai zero', 'açaí zero', 'acai fitness', 'açaí fitness', 'sorveteria de acai', 'tigela de acai', 'tigela de açaí', 'acai com complementos', 'açaí com complementos', 'acai original', 'açaí original', 'acai do para', 'açaí do pará', 'acai amazonia', 'acai e cupuacu', 'acai da', 'açaí da', 'cafe e acai', 'café e açaí'],
    'casas de açaí': ['casa de acai', 'casa de açaí', 'casa do acai', 'casa do açaí', 'acaiteria', 'açaiteria', 'mundo do acai', 'mundo do açaí', 'imperio do acai', 'tigela de acai', 'tigela de açaí', 'acai bowl', 'açaí bowl', 'acai delivery', 'açaí delivery', 'acai cremoso', 'acai express', 'açaí express', 'acai concept', 'açaí concept', 'acai gourmet', 'acai premium', 'casa amazonia acai', 'casa nordeste acai', 'rei do acai', 'rei do açaí', 'acai original', 'açaí do para', 'casa do cupuacu', 'casa do guarana acai', 'casa de polpa acai', 'açaí em copo', 'açaí em tigela', 'casa do sorbet acai', 'centro do açaí', 'casa do açaí com complemento', 'casa do açaí gourmet', 'casa de açaí premium', 'casa de açaí natural', 'casa de açaí amazonia', 'casa açaí fitness', 'casa do bowl açaí', 'casa açaí 24h'],
    'smoothie bars': ['smoothie', 'smoothies', 'smoothie bar', 'smoothie bars', 'smoothie shop', 'casa do smoothie', 'bar de smoothie', 'juice and smoothie', 'juice smoothie bar', 'vitaminas naturais bar', 'bar de vitaminas', 'vitamin bar', 'shake bar', 'shake natural', 'protein shake bar', 'casa de shakes', 'casa do shake', 'casa de smoothies', 'smoothie fit', 'smoothie saudavel', 'smoothie saudável', 'smoothie detox', 'detox bar smoothie', 'bowl e smoothie', 'acai e smoothie', 'açaí e smoothie', 'smoothie e bowl', 'açai bowl smoothie', 'smoothie funcional', 'smoothie proteico', 'smoothie de frutas', 'smoothie organico', 'smoothie orgânico', 'smoothie cafe', 'smoothie premium'],
    'frozen yogurts': ['frozen yogurt', 'frozen yogurts', 'frozen iogurte', 'iogurte gelado', 'sorvete de iogurte', 'casa do frozen', 'casa do frozen yogurt', 'froyo', 'froyo bar', 'froyo shop', 'casa do froyo', 'frozen natural iogurte', 'frozen iogurte natural', 'iogurteria', 'iogurterias', 'iogurte congelado', 'frozen artesanal', 'frozen yogurt artesanal', 'yogurt land', 'yogoberry', 'yogofresh', 'yoggi', 'frozen iogurte gourmet', 'iogurte cremoso gelado', 'frozen com toppings', 'frozen self service', 'iogurteria gelada', 'frozen yogurt natural', 'frozen yogurt fit', 'frozen iogurte fit', 'frozen iogurte zero', 'iogurte gelado fit', 'casa do iogurte gelado', 'frozen yogurt premium', 'frozen yogurt delivery', 'iogurteria delivery'],
    'bubble tea': ['bubble tea', 'bubble tea shop', 'bubbletea', 'bubble tea bar', 'casa do bubble tea', 'casa de bubble tea', 'boba tea', 'boba shop', 'boba store', 'boba tea shop', 'cha de bolinhas', 'chá de bolinhas', 'cha boba', 'chá boba', 'milk tea', 'milk tea shop', 'casa do milk tea', 'pearl tea', 'tapioca pearl tea', 'taiwan tea', 'taiwan bubble tea', 'cha taiwanes', 'chá taiwanês', 'cha asiatico bubble', 'casa do boba', 'kung fu tea', 'happy lemon', 'gong cha', 'cha cha bubble', 'fresh tea bubble', 'fruit tea bubble', 'matcha bubble tea', 'fruit bubble tea'],
    'casas de sucos': ['casa de sucos', 'sucos naturais', 'sucos naturais loja', 'suco bar', 'juice bar', 'vitaminas e sucos', 'juice bar loja', 'bar de sucos', 'suco natural loja', 'suqueria'],

    // ===== CAFETERIAS =====
    'cafeterias': ['cafeteria', 'cafeterias', 'café', 'cafe', 'cafés', 'coffee', 'coffee shop', 'coffee shops', 'casa do cafe', 'casa do café', 'cafeteria gourmet', 'cafeteria especial', 'cafe especial', 'café especial', 'cafe gourmet', 'café gourmet', 'cafe boutique', 'cafe artesanal', 'café artesanal', 'cafe com leite', 'cafe e bistro', 'cafe e padaria', 'café e padaria', 'cafeteria padaria', 'cafe doceria', 'cafe e doceria', 'cafe e confeitaria', 'café e confeitaria', 'cafe da manha', 'café da manhã', 'brunch cafeteria', 'cafe coworking', 'cafe com livros', 'cafe livraria', 'cafe pet friendly', 'cafe vegano', 'café vegano', 'cafe italiano', 'café italiano', 'cafe colonial', 'café colonial', 'cafe expresso', 'café expresso', 'cafe terceira onda', 'café terceira onda', 'starbucks', 'kopenhagen cafe', 'fran s cafe'],

    // ===== BARES =====
    'bares': barSearchTerms,
    'representantes': representativeSearchTerms,

    // ===== SUPERMERCADOS E MERCADOS =====
    'supermercados': ['supermercado', 'supermercados', 'rede de supermercados', 'supermarket', 'rede supermercadista', 'compre bem', 'bom preco', 'bom preço'],
    'hipermercados': ['hipermercado', 'hipermercados', 'hiper', 'mega supermercado', 'rede hiper', 'extra hiper', 'carrefour hiper', 'walmart', 'sams club', 'makro'],
    'mercados': ['mercado', 'mercados', 'minimercado', 'mini mercado', 'mercadinho', 'mercearia', 'mercado de bairro', 'mercado popular', 'auto serviço', 'autoservico', 'mercado familiar', 'mercado central', 'mercado municipal', 'empório mercado', 'emporio mercado', 'lojinha de bairro', 'mercado express', 'mercado 24h', 'mercado e padaria', 'mini mercado e padaria'],
    'mercearias': ['mercearia', 'mercearias', 'armazem', 'armazém', 'secos e molhados', 'mercadinho', 'minimercado', 'mini mercado', 'venda', 'bodega', 'quitanda', 'mercearia de bairro', 'empório mercearia', 'casa de secos', 'casa de armazem', 'armazem de bairro', 'armarinho mercearia', 'mercearia popular', 'mercearia tradicional', 'mercearia familiar', 'mercearia portuguesa'],

    // ===== FARMÁCIAS E DROGARIAS =====
    'farmácias': ['farmacia', 'farmácia', 'farmacias', 'farmácias', 'drogaria', 'drogarias', 'farmacia popular', 'farmácia popular', 'farmacia de manipulacao', 'farmácia de manipulação', 'farmacia magistral', 'botica', 'farmacia homeopatica', 'farmácia homeopática', 'farmacia natural', 'farmácia natural', 'farmacia veterinaria', 'farmácia veterinária', 'drogaria popular', 'farmacia 24h', 'farmácia 24h', 'farmacia delivery', 'farmácia delivery', 'farmacia comunitaria', 'farmacia hospitalar', 'farmácia hospitalar', 'rede de farmacias', 'rede de drogarias', 'farmacia raia', 'droga raia', 'drogasil', 'pague menos farmacia', 'panvel', 'farmacia central', 'farmacia sao joao', 'farmácia são joão', 'drogaria sao paulo', 'drogaria são paulo', 'farmacia avenida', 'farmacia do trabalhador'],
    'farmácias e drogarias': ['farmacia', 'farmácia', 'drogaria', 'drogarias', 'farmacia popular', 'farmácia popular', 'farmacia 24h', 'farmacia delivery', 'rede de farmacias', 'rede de drogarias', 'drogaria popular', 'farmacia comunitaria', 'farmacia magistral', 'farmacia homeopatica', 'farmacia natural', 'botica', 'farmacia central', 'drogaria central', 'farmacia do bairro', 'farmacia conveniencia', 'drogaria conveniencia', 'farmacia raia', 'droga raia', 'drogasil', 'pague menos', 'panvel', 'farmacia sao joao', 'drogaria sao paulo', 'farmacia avenida', 'farmacia popular do brasil', 'farmacia hospitalar', 'farmacia veterinaria', 'farmacia generica', 'farmacia genérica', 'farmacia de plantao', 'farmacia de plantão'],
    'drogarias': ['drogaria', 'drogarias', 'farmacia', 'farmácia', 'drogaria popular', 'drogaria 24h', 'drogaria delivery', 'rede de drogarias', 'drogaria central', 'drogaria do bairro', 'drogaria sao paulo', 'drogaria são paulo', 'drogaria pague menos', 'droga raia', 'drogasil', 'panvel', 'drogaria nissei', 'drogaria onofre', 'drogaria araujo', 'drogaria araújo', 'drogaria globo', 'drogaria venancio', 'drogaria venâncio', 'drogaria farmais', 'drogaria farma conde', 'drogaria total', 'drogaria popular brasil', 'drogaria de manipulacao', 'drogaria homeopatica', 'drogaria veterinaria', 'drogaria comunitaria', 'drogaria de plantao', 'drogaria conveniente', 'drogaria conveniencia', 'drogaria express'],
    'farmácias de manipulação': ['farmacia de manipulacao', 'farmácia de manipulação', 'farmacia manipulacao', 'farmácias de manipulação', 'manipulacao farmaceutica', 'manipulação farmacêutica', 'farmacia magistral', 'farmácia magistral', 'medicamento manipulado', 'medicamentos manipulados', 'formula manipulada', 'fórmula manipulada', 'farmacia formulas', 'farmácia fórmulas', 'farmacia homeopatica', 'farmácia homeopática', 'manipulacao de cosmeticos', 'manipulação de cosméticos', 'cosmeticos manipulados', 'cosméticos manipulados', 'manipulacao veterinaria', 'manipulação veterinária', 'manipulacao alopatica', 'farmacia florais', 'farmácia florais', 'farmacia natural manipulacao', 'farmacia ortomolecular', 'farmácia ortomolecular', 'manipulacao dermatologica', 'manipulação dermatológica', 'farmacia personalizada', 'manipulacao capilar', 'manipulação capilar', 'farmacia tradicional manipulacao', 'manipulado farmaceutico'],

    // ===== PET =====
    'pet shop': ['pet shop', 'petshop', 'pet shops', 'petshops', 'pet center', 'pet store', 'pet boutique', 'animais', 'agropet', 'banho e tosa', 'racao', 'ração', 'loja de pet', 'loja para pets', 'loja de animais', 'loja de produtos pet', 'pet shop com banho e tosa', 'pet shop 24h', 'pet shop delivery', 'pet shop online', 'pet shop completo', 'centro pet', 'mundo pet', 'planeta pet', 'clinica e pet shop', 'clínica e pet shop', 'pet shop com veterinario', 'pet shop com hotel', 'pet shop premium', 'casa pet', 'casa do pet', 'rede pet shop', 'pet shop bairro', 'pet shop com aquarismo', 'pet shop com aves', 'pet shop com gatos', 'pet shop com caes', 'pet shop com cães', 'agropet pet shop', 'super pet'],
    'pet shops': ['pet shop', 'petshop', 'pet shops', 'petshops', 'pet center', 'animais', 'agropet', 'banho e tosa', 'racao', 'ração', 'loja de pet', 'loja para pets', 'loja de animais', 'loja de produtos pet', 'pet store', 'pet boutique', 'pet shop com banho e tosa', 'pet shop 24h', 'pet shop delivery', 'pet shop online', 'pet shop completo', 'centro pet', 'mundo pet', 'planeta pet', 'clinica e pet shop', 'clínica e pet shop', 'pet shop com veterinario', 'pet shop com veterinário', 'pet shop com hotel', 'pet shop com creche', 'pet shop premium', 'franquia de pet shop', 'rede de pet shops', 'pet shop pequeno porte', 'pet shop bairro', 'pet shop com farmacia veterinaria', 'pet shop com aquarismo', 'pet shop com aves', 'pet shop com roedores', 'pet shop com gatos', 'pet shop com caes', 'pet shop com cães'],
    'loja de ração pet': ['racao', 'ração', 'racao pet', 'ração pet', 'agropet', 'casa de racao', 'casa de ração', 'loja de racao', 'loja de ração', 'loja de racao pet', 'agropecuaria pet', 'agropecuária pet', 'pet shop racao', 'pet shop ração', 'distribuidora de racao', 'distribuidor de racao', 'racao para caes', 'ração para cães', 'racao para gatos', 'ração para gatos', 'racao para cavalos', 'racao para passaros', 'ração para pássaros', 'racao para peixes', 'racao para aves', 'racao para roedores', 'casa de racoes', 'casa de rações', 'depósito de racao', 'deposito de ração', 'racao premium', 'racao super premium', 'racao a granel', 'ração a granel', 'centro pet racao', 'loja agropecuaria', 'loja agropecuária', 'depósito de produtos pet', 'racao e produtos pet', 'racao para porte pequeno', 'racao para porte grande', 'rações pet', 'racoes pet', 'feed pet'],
    'banho e tosa': ['banho e tosa', 'banho-e-tosa', 'tosador', 'tosa', 'pet grooming', 'grooming pet', 'estetica animal', 'estética animal', 'estetica pet', 'estética pet', 'salao pet', 'salão pet', 'salao de banho e tosa', 'salão de banho e tosa', 'spa pet', 'spa para caes', 'spa para cães', 'spa para gatos', 'banho pet', 'banho self service pet', 'banho self-service pet', 'banho a seco pet', 'tosa higienica', 'tosa higiênica', 'tosa na tesoura', 'tosa na maquina', 'tosa na máquina', 'pet grooming spa', 'pet shop com banho e tosa', 'pet center banho', 'banho terapeutico pet', 'banho terapêutico pet', 'tosa especializada', 'banho relaxante pet', 'estetica canina', 'estética canina', 'estetica felina', 'estética felina', 'tosa baby pet', 'tosa lion', 'tosa de raca', 'tosa de raça'],
    'hotéis pet': ['hotel pet', 'hotel para caes', 'hotel para cães', 'hotel para gatos', 'hotelzinho pet', 'hospedagem pet', 'hospedagem para caes', 'hospedagem para cães', 'hospedagem para animais', 'hotel para animais', 'pousada pet', 'pousada para caes', 'pousada para cães', 'creche e hotel pet', 'daycare pet', 'pet hotel', 'dog hotel', 'cat hotel', 'resort pet', 'spa pet', 'hotel pet de luxo', 'hospedagem canina', 'hospedagem felina', 'hotel para pets pequenos', 'hotel para caes grandes', 'hospedagem com banho', 'hospedagem com adestramento', 'pet sitter hotel', 'hospedaria pet', 'hotel pet 24h', 'hospedagem domiciliar pet', 'hospedagem pet com camera', 'hospedagem pet com webcam', 'hotel pet ar condicionado', 'pet resort', 'pet spa', 'canil hotel', 'gatil hotel', 'pousada canina', 'pet care hotel', 'hotelzinho canino', 'estadia pet', 'diaria pet', 'diária pet', 'pernoite pet', 'pet hospedagem', 'hospedagem para cachorro', 'hotel canino', 'estadia para pet'],
    'creches pet': ['creche pet', 'creche para caes', 'day care pet', 'pet daycare', 'daycare canino', 'day care canino', 'creche canina', 'creche para caes e gatos', 'pet sitter', 'cuidador pet', 'pet day care', 'cuidador de caes diario', 'daycare para caes e gatos'],
    'clínicas veterinárias': ['clinica veterinaria', 'clínica veterinária', 'clinicas veterinarias', 'veterinario', 'veterinária', 'veterinaria', 'medico veterinario', 'médico veterinário', 'hospital veterinario', 'hospital veterinário', 'centro veterinario', 'centro veterinário', 'consultorio veterinario', 'consultório veterinário', 'pronto socorro veterinario', 'pronto atendimento veterinario', 'clinica medica veterinaria', 'clinica vet', 'clinica vet 24h', 'clinica veterinaria 24h', 'clinica veterinaria popular', 'centro medico veterinario', 'centro médico veterinário', 'clinica de animais', 'clinica para caes e gatos', 'clinica para cães e gatos', 'clinica veterinaria pet', 'vet pet', 'pet vet', 'clinica de aves veterinaria', 'clinica de exoticos veterinaria', 'clinica de equinos veterinaria', 'clinica veterinaria oncologica', 'oncologia veterinaria', 'oftalmologia veterinaria', 'cardiologia veterinaria', 'ortopedia veterinaria', 'dermatologia veterinaria', 'odontologia veterinaria', 'fisioterapia veterinaria', 'crmv veterinario', 'consultorio vet', 'centro de especialidades veterinarias'],
    'adestramento de animais': ['adestramento', 'adestramento de animais', 'adestramento de caes', 'adestramento de cães', 'adestramento canino', 'adestrador', 'adestrador canino', 'adestrador de caes', 'adestrador de cães', 'adestradora', 'adestradora canina', 'treinamento de caes', 'treinamento de cães', 'treinamento canino', 'treinador canino', 'treinador de caes', 'treinador de cães', 'escola para caes', 'escola para cães', 'escola de adestramento', 'escola canina', 'centro de adestramento', 'adestramento positivo', 'adestramento profissional', 'adestramento comportamental', 'comportamento canino', 'consultor comportamental canino', 'adestramento residencial', 'adestramento em casa', 'adestramento delivery', 'adestramento de filhotes', 'adestramento de cachorros', 'pet trainer', 'dog trainer', 'curso para caes', 'curso para cães', 'aula para caes', 'aula para cães', 'adestramento basico', 'adestramento básico', 'adestramento avancado', 'adestramento avançado', 'cao guia adestramento', 'adestramento k9'],
    'fabricantes de ração pet': ['fabrica de racao', 'fábrica de ração', 'fabricante de racao', 'fabricante de ração', 'industria de racao pet', 'indústria de ração pet', 'racao pet', 'ração pet', 'nutricao animal', 'nutrição animal', 'alimento para animais', 'alimentos para animais', 'alimento pet', 'industria de alimentos pet', 'fabrica de alimentos pet', 'pet food', 'pet food industry', 'racao para caes', 'racao para cães', 'racao para gatos', 'racao para aves', 'racao para peixes', 'fabrica de petiscos', 'industria de petiscos pet', 'racao premium', 'racao super premium', 'racao economica', 'racao natural', 'racao seca', 'racao umida', 'fabrica de racao pet', 'fabricante de racao animal', 'nutricao animal fabrica'],
    'indústrias de produtos pet': ['industria pet', 'indústria pet', 'industria de produtos pet', 'indústria de produtos pet', 'fabrica de racao', 'fábrica de ração', 'produtos pet', 'fabricante de produtos pet', 'industria de acessorios pet', 'indústria de acessórios pet', 'fabrica de coleiras', 'industria de coleiras', 'industria de roupas pet', 'indústria de roupas pet', 'industria de brinquedos pet', 'industria de areia higienica', 'indústria de areia higiênica', 'fabrica de areia higienica', 'industria de petiscos', 'fabricante de petiscos pet', 'industria de tapete higienico', 'industria de comedouros', 'industria de bebedouros', 'industria de caminhas pet', 'industria de casinhas pet', 'industria de transportadoras pet', 'industria de guias pet', 'industria de focinheiras', 'industria de cosmeticos pet', 'indústria de cosméticos pet', 'industria de shampoo pet', 'industria de medicamentos pet', 'industria farmaceutica veterinaria', 'indústria farmacêutica veterinária', 'industria de suplementos pet', 'industria de snacks pet', 'industria de brinquedos para caes', 'industria de brinquedos para gatos', 'industria de produtos veterinarios', 'fabrica de produtos pet', 'fabricante pet products', 'acessorios pet industria'],

    // ===== SAÚDE =====
    'clínicas': ['clinica', 'clínica', 'clinicas', 'clínicas', 'consultorio', 'consultório', 'clinica medica', 'clínica médica', 'clinica odontologica', 'clínica odontológica', 'centro medico', 'centro médico', 'policlinica', 'policlínica', 'centro clinico', 'centro clínico', 'clinica popular', 'clinica integrada', 'clínica integrada', 'clinica multiprofissional', 'clinica especializada', 'clínica especializada', 'consultorio medico', 'consultório médico', 'consultorio odontologico', 'consultório odontológico', 'consultorio veterinario', 'consultório veterinário', 'clinica de exames', 'clinica veterinaria', 'clinica de fisioterapia', 'clinica de psicologia', 'clinica de estetica', 'clinica de dermatologia', 'clinica de oftalmologia', 'clinica de pediatria', 'clinica de cardiologia', 'clinica de ginecologia', 'clinica de ortopedia', 'clinica de nutricao', 'clinica de fonoaudiologia', 'clinica multidisciplinar'],
    'clínicas médicas': ['clinica medica', 'consultorio medico', 'centro medico', 'policlinica', 'policlínica', 'consultorio multiplo', 'consultório múltiplo', 'ambulatorio', 'ambulatório', 'medico clinica', 'médico clínica'],
    'clínicas odontológicas': ['clinica odontologica', 'clínica odontológica', 'clinicas odontologicas', 'consultorio odontologico', 'consultório odontológico', 'dentista', 'dentistas', 'odontologia', 'odontologia clinica', 'odontologia integrada', 'odontologia estetica', 'odontologia estética', 'clinica de odontologia', 'consultorio de odontologia', 'odontoclinica', 'odontoclínica', 'odontocenter', 'centro odontologico', 'centro odontológico', 'centro de odontologia', 'clinica dental', 'clínica dental', 'odonto company', 'odontocompany', 'orthopride', 'sorridents', 'oralsin', 'odontologia familiar', 'odontologia infantil clinica', 'odontologia geriatrica', 'odontopediatria clinica', 'ortodontia clinica', 'implantodontia clinica', 'clinica de implante dentario', 'periodontia clinica', 'endodontia clinica', 'protese dentaria clinica', 'harmonizacao orofacial clinica', 'clinica odontologica popular', 'clinica odontologica 24h', 'odontologia preventiva clinica'],
    'clínicas médicas e odontológicas': ['clinica', 'clinica medica', 'clinica odontologica', 'consultorio medico', 'consultorio odontologico', 'policlinica odonto', 'clinica multipla', 'consultorio medico odonto', 'centro clinico odonto', 'centro clinico medico dental', 'clinica saude bucal e medica'],
    'hospitais': ['hospital', 'hospitais', 'pronto socorro', 'pronto-socorro', 'pronto atendimento', 'pronto-atendimento', 'santa casa', 'santa casa de misericordia', 'casa de saude', 'casa de saúde', 'hospital geral', 'hospital regional', 'hospital municipal', 'hospital estadual', 'hospital universitario', 'hospital universitário', 'hospital de clinicas', 'hospital de clínicas', 'hospital materno infantil', 'maternidade hospital', 'hospital infantil', 'hospital pediatrico', 'hospital pediátrico', 'hospital cardiologico', 'hospital cardiológico', 'hospital oncologico', 'hospital oncológico', 'hospital ortopedico', 'hospital ortopédico', 'hospital psiquiatrico', 'hospital psiquiátrico', 'hospital militar', 'hospital albert einstein', 'hospital sirio libanes', 'hospital sírio libanês', 'instituto hospitalar', 'centro hospitalar', 'rede hospitalar', 'hospital de pronto socorro', 'hps hospital', 'hospital privado', 'hospital publico', 'hospital público', 'beneficencia hospital', 'beneficência hospital'],
    'hospitais e pronto-atendimentos': ['hospital', 'hospitais', 'pronto atendimento', 'pronto-atendimento', 'pronto socorro', 'pronto-socorro', 'santa casa', 'casa de saude', 'casa de saúde', 'pa pronto atendimento', 'upa', 'unidade de pronto atendimento', 'centro de emergencia', 'centro de emergência', 'pa 24h', 'pa 24 horas', 'pronto atendimento 24h', 'pronto socorro 24h', 'pronto socorro infantil', 'pronto atendimento infantil', 'pronto socorro adulto', 'pronto atendimento adulto', 'hospital de emergencia', 'hospital de emergência', 'emergencia hospital', 'emergência hospital', 'hospital municipal pa', 'pa municipal', 'hospital de urgencia', 'hospital de urgência', 'centro de pronto atendimento', 'pronto socorro veterinario', 'hps pronto socorro', 'hps emergencia', 'hospital regional pa', 'pa regional', 'pronto socorro 24 horas'],
    'laboratórios': ['laboratorio', 'laboratório', 'laboratorios', 'laboratórios', 'laboratorio de analises clinicas', 'laboratório de análises clínicas', 'analises clinicas', 'análises clínicas', 'diagnostico', 'diagnóstico', 'patologia clinica', 'patologia clínica', 'laboratorio clinico', 'laboratório clínico', 'laboratorio de patologia', 'laboratorio de exames', 'laboratório de exames', 'lab de exames', 'centro de exames laboratoriais', 'laboratorio bioquimico', 'laboratório bioquímico', 'laboratorio de microbiologia', 'laboratorio de hematologia', 'laboratorio de hormônios', 'laboratorio de citologia', 'laboratorio dasa', 'fleury laboratorio', 'sabin laboratorio', 'hermes pardini', 'laboratorio alvaro', 'álvaro laboratorio', 'laboratorio sao marcos', 'laboratorio premium', 'laboratorio popular', 'laboratorio toxicologico', 'laboratório toxicológico', 'lab analises', 'laboratorio veterinario', 'laboratorio dna', 'laboratorio de paternidade'],
    'laboratórios e centros de diagnóstico': ['laboratorio', 'laboratório', 'laboratorios', 'analises clinicas', 'análises clínicas', 'diagnostico', 'diagnóstico', 'centro de diagnostico', 'centro de diagnóstico', 'centro diagnostico por imagem', 'imagem diagnostica', 'imagem diagnóstica', 'medicina diagnostica', 'medicina diagnóstica', 'laboratorio de imagem', 'centro de exames', 'centro de exames laboratoriais', 'laboratorio clinico', 'laboratorio bioquimico', 'laboratorio de patologia', 'laboratorio de microbiologia', 'lab diagnostico', 'instituto de diagnostico', 'instituto de diagnóstico', 'clinica de diagnostico', 'clínica de diagnóstico', 'centro de imagem', 'centro de radiologia diagnostica', 'centro de tomografia', 'centro de ressonancia', 'centro de ultrassonografia', 'centro de mamografia', 'centro de densitometria', 'fleury', 'dasa', 'hermes pardini', 'alvaro centro', 'sabin diagnostico', 'lavoisier', 'centro diagnostico delboni'],
    'clínicas de fisioterapia': ['fisioterapia', 'fisioterapeuta', 'fisioterapeutas', 'clinica de fisioterapia', 'clínica de fisioterapia', 'consultorio de fisioterapia', 'consultório de fisioterapia', 'centro de fisioterapia', 'reabilitacao', 'reabilitação', 'reabilitacao fisica', 'reabilitação física', 'fisioterapia ortopedica', 'fisioterapia ortopédica', 'fisioterapia neurologica', 'fisioterapia neurológica', 'fisioterapia respiratoria', 'fisioterapia respiratória', 'fisioterapia esportiva', 'fisioterapia desportiva', 'fisioterapia geriatrica', 'fisioterapia geriátrica', 'fisioterapia pediatrica', 'fisioterapia pediátrica', 'fisioterapia uroginecologica', 'fisioterapia pelvica', 'fisioterapia pélvica', 'fisioterapia rpg', 'rpg fisioterapia', 'pilates clinico fisioterapia', 'fisioterapia traumato ortopedica', 'fisioterapia manual', 'osteopatia fisioterapia', 'quiropraxia fisioterapia', 'acupuntura fisioterapia', 'fisioterapia domiciliar', 'fisioterapia hospitalar', 'fisioterapia pos cirurgica', 'fisioterapia pós cirúrgica', 'fisioterapia do trabalho', 'pilates e fisioterapia', 'crefito fisioterapia'],
    'clínicas de fisioterapia e reabilitação': ['fisioterapia', 'reabilitacao', 'reabilitação', 'fisioterapeuta', 'clinica de reabilitacao', 'clínica de reabilitação', 'centro de reabilitacao', 'centro de reabilitação', 'reabilitacao fisica', 'reabilitacao motora', 'reabilitação motora', 'reabilitacao neurologica', 'reabilitacao ortopedica', 'reabilitacao cardiaca', 'reabilitacao cardíaca', 'reabilitacao pulmonar', 'reabilitacao pos avc', 'reabilitação pós avc', 'reabilitacao pos cirurgica', 'fisioterapia neurofuncional', 'fisioterapia ortopedica reabilitacao', 'reabilitacao geriatrica', 'reabilitação geriátrica', 'reabilitacao pediatrica', 'reabilitacao desportiva', 'reabilitacao esportiva', 'centro multidisciplinar reabilitacao', 'centro de reabilitacao motora', 'fisioterapia rpg reabilitacao', 'pilates reabilitacao', 'hidroterapia reabilitacao', 'fisioterapia aquatica', 'reabilitacao do assoalho pelvico', 'centro integrado reabilitacao', 'reabilitacao integral', 'centro de fisioterapia e reabilitacao', 'crefito reabilitacao', 'instituto de reabilitacao'],
    'ortopedias': ['ortopedia', 'ortopedias', 'loja de ortopedia', 'casa de ortopedia', 'produtos ortopedicos', 'produtos ortopédicos', 'orteses', 'órteses', 'proteses ortopedicas', 'próteses ortopédicas', 'orteses e proteses', 'casa de orteses e proteses', 'palmilhas ortopedicas', 'palmilhas ortopédicas', 'colares cervicais ortopedia', 'tornozeleiras ortopedicas', 'joelheiras ortopedicas', 'cotoveleiras ortopedicas', 'pulseiras ortopedicas', 'cintas ortopedicas', 'cinta abdominal ortopedica', 'colete ortopedico', 'colete ortopédico', 'tipoia ortopedica', 'imobilizadores ortopedicos', 'andadores ortopedicos', 'muletas ortopedia', 'cadeira de rodas ortopedia', 'bota ortopedica', 'bota ortopédica', 'sandalia ortopedica', 'calçado ortopedico', 'calcado ortopedico', 'sapato ortopedico', 'meia ortopedica', 'meia de compressao ortopedica', 'travesseiro ortopedico', 'travesseiro ortopédico', 'colchao ortopedico', 'colchão ortopédico', 'cama hospitalar ortopedia', 'casa do ortopedista', 'loja medico ortopedica'],
    'ortopedias e lojas de produtos ortopédicos': ['ortopedia', 'loja de ortopedia', 'casa de ortopedia', 'produtos ortopedicos', 'produtos ortopédicos', 'orteses e proteses', 'órteses e próteses', 'loja de produtos ortopedicos', 'casa de produtos ortopedicos', 'palmilhas ortopedicas', 'colares cervicais', 'joelheiras ortopedicas', 'tornozeleiras ortopedicas', 'cotoveleiras ortopedicas', 'cintas ortopedicas', 'cinta abdominal', 'coletes ortopedicos', 'tipoias ortopedicas', 'imobilizadores ortopedicos', 'andadores', 'muletas', 'cadeira de rodas', 'cadeiras de rodas', 'bota ortopedica', 'sapato ortopedico', 'sandalia ortopedica', 'calcados ortopedicos', 'meias de compressao', 'travesseiros ortopedicos', 'colchoes ortopedicos', 'cama hospitalar', 'cama hospitalar venda', 'produtos hospitalares ortopedia', 'fralda geriatrica ortopedia', 'casa do ortopedista', 'loja de fisioterapia ortopedia', 'pulseira ortopedica', 'orteses cervicais', 'colete lombar ortopedia', 'colete corretor postural'],
    'clínicas de estética': ['clinica de estetica', 'clínica de estética', 'clinica estetica', 'centro de estetica', 'centro estetico', 'centro estético', 'espaco de estetica', 'espaço de estética', 'instituto de estetica', 'instituto de beleza estetica', 'estetica facial', 'estética facial', 'estetica corporal', 'estética corporal', 'estetica avancada', 'estética avançada', 'esteticista clinica', 'limpeza de pele clinica', 'peeling clinica', 'drenagem linfatica clinica', 'criolipolise clinica', 'criolipólise clínica', 'radiofrequencia estetica', 'radiofrequência estética', 'ultrassom microfocado clinica', 'lipolaser clinica', 'depilacao a laser clinica', 'depilação a laser clínica', 'micropigmentacao clinica', 'design de sobrancelhas clinica', 'tratamentos faciais clinica', 'tratamentos corporais clinica', 'spa estetica', 'clinica esteticista', 'preenchimento facial clinica', 'botox clinica estetica', 'harmonizacao facial clinica estetica', 'massagem modeladora clinica', 'pos operatorio estetica', 'lipo enzimatica clinica'],
    'clínicas de psicologia': ['clinica de psicologia', 'clínica de psicologia', 'consultorio de psicologia', 'consultório de psicologia', 'psicologo', 'psicólogo', 'psicologa', 'psicóloga', 'psicologos', 'psicólogos', 'psicoterapia', 'consultorio psicologico', 'centro de psicologia', 'instituto de psicologia clinica', 'psicologia clinica', 'psicologia clínica', 'psicologia infantil', 'psicologia infanto juvenil', 'psicologia adolescente', 'psicologia adulto', 'psicologia familiar clinica', 'psicologia de casal clinica', 'terapia de casal clinica', 'terapia familiar clinica', 'psicoterapia individual', 'psicoterapia infantil', 'psicoterapia adulto', 'terapia cognitivo comportamental', 'tcc clinica', 'psicanalise clinica', 'psicanálise clínica', 'gestalt terapia clinica', 'psicologia humanista clinica', 'psicologia comportamental clinica', 'analise do comportamento clinica', 'aba clinica psicologia', 'neuropsicologia clinica', 'avaliacao psicologica clinica', 'avaliação psicológica', 'laudos psicologicos clinica', 'psicologia online', 'psicoterapeuta'],
    'nutricionistas': ['nutricionista', 'nutricionistas', 'nutricao', 'nutrição', 'consultorio de nutricao', 'consultório de nutrição', 'consultorio de nutricionista', 'clinica de nutricao', 'clínica de nutrição', 'clinica nutricional', 'centro de nutricao', 'espaco de nutricao', 'espaço de nutrição', 'nutricao clinica', 'nutrição clínica', 'nutricao esportiva', 'nutrição esportiva', 'nutricao funcional', 'nutrição funcional', 'nutricao comportamental', 'nutricao infantil', 'nutricao materno infantil', 'nutricao geriatrica', 'nutricao oncologica', 'nutricionista esportivo', 'nutricionista clinico', 'nutricionista funcional', 'nutricionista infantil', 'nutricionista materno infantil', 'nutricionista hospitalar', 'nutricionista esportiva', 'nutricionista comportamental', 'consulta nutricional', 'consulta de nutricao', 'avaliacao nutricional', 'avaliação nutricional', 'plano alimentar nutricionista', 'reeducacao alimentar nutricionista', 'reeducação alimentar', 'emagrecimento nutricionista', 'crn nutricionista', 'nutricao vegetariana', 'nutricao vegana'],
    'fonoaudiólogos': ['fonoaudiologo', 'fonoaudiólogo', 'fonoaudiologa', 'fonoaudióloga', 'fonoaudiologos', 'fonoaudiólogos', 'fonoaudiologia', 'consultorio de fonoaudiologia', 'consultório de fonoaudiologia', 'clinica de fonoaudiologia', 'clínica de fonoaudiologia', 'centro de fonoaudiologia', 'espaco de fonoaudiologia', 'fono', 'fonoterapia', 'fonoaudiologia clinica', 'fonoaudiologia infantil', 'fonoaudiologia escolar', 'fonoaudiologia hospitalar', 'fonoaudiologia neurofuncional', 'fonoaudiologia neurologica', 'fonoaudiologia geriatrica', 'fonoaudiologia geriátrica', 'fonoaudiologia pediatrica', 'fonoaudiologia pediátrica', 'fonoaudiologia voz', 'fonoaudiologia audiologia', 'audiologia fonoaudiologia', 'avaliacao fonoaudiologica', 'avaliação fonoaudiológica', 'terapia fonoaudiologica', 'terapia da fala', 'terapia da linguagem', 'reabilitacao auditiva fono', 'reabilitação auditiva', 'terapia miofuncional', 'fonoaudiologia hospitalar disfagia', 'aparelho auditivo fono', 'crfa fonoaudiologo', 'fonoaudiologo do trabalho', 'fonoaudiologa infantil', 'gagueira fonoaudiologia'],
    'planos de saúde': ['plano', 'plano de saude', 'operadora de saude', 'convenio medico', 'saude suplementar', 'assistencia medica', 'assistência médica', 'seguro saude', 'seguro saúde', 'convenio medico empresa', 'plano medico', 'operadora de planos'],
    'home care': ['homecare', 'home care', 'atendimento domiciliar', 'enfermagem domiciliar', 'cuidado domiciliar', 'internacao domiciliar', 'internação domiciliar', 'enfermagem em casa', 'saude em casa', 'saúde em casa', 'home health care', 'atencao domiciliar', 'atenção domiciliar'],
    'spas': ['spa', 'spas', 'day spa', 'day-spa', 'spa urbano', 'spa de beleza', 'spa estetico', 'spa estético', 'spa relaxante', 'spa de massagem', 'spa terapeutico', 'spa terapêutico', 'spa medico', 'spa médico', 'spa wellness', 'wellness spa', 'spa hotel', 'spa de hotel', 'spa resort', 'resort spa', 'spa de pes', 'spa dos pés', 'spa de maos', 'spa das mãos', 'spa para noivas', 'spa noiva', 'spa pet', 'pet spa', 'casa de massagens spa', 'centro de massagem spa', 'spa zen', 'spa oriental', 'spa tailandes', 'spa tailandês', 'spa ayurveda', 'spa termal', 'banho turco spa', 'sauna spa', 'spa rituais', 'spa rituais de relaxamento', 'casa de spa', 'spa boutique', 'spa premium', 'spa de luxo'],

    // ===== HOSPITAIS ESPECIALIZADOS =====
    'hospitais psiquiátricos': ['hospital psiquiatrico', 'hospital psiquiátrico', 'hospitais psiquiatricos', 'clinica psiquiatrica', 'clínica psiquiátrica', 'instituto de psiquiatria', 'centro de saude mental', 'centro de saúde mental', 'hospital de saude mental', 'hospital dia psiquiatrico', 'hospital de internacao psiquiatrica', 'caps psiquiatrico', 'clinica de internacao psiquiatrica', 'sanatorio psiquiatrico', 'sanatório psiquiátrico', 'clinica psiquiatrica de internacao'],
    'hospitais oncológicos': ['hospital oncologico', 'hospital oncológico', 'hospitais oncologicos', 'instituto do cancer', 'instituto do câncer', 'centro de oncologia', 'centro oncologico', 'centro oncológico', 'hospital do cancer', 'hospital do câncer', 'icesp', 'inca instituto nacional do cancer', 'oncologia hospital', 'centro de tratamento oncologico', 'hospital de quimioterapia', 'hospital de radioterapia', 'instituto de oncologia'],
    'hospitais cardiológicos': ['hospital cardiologico', 'hospital cardiológico', 'hospitais cardiologicos', 'instituto do coracao', 'instituto do coração', 'incor', 'instituto de cardiologia', 'centro de cardiologia hospital', 'hospital do coracao', 'hospital do coração', 'hospital cardio', 'hospital cardiovascular', 'centro cardiovascular hospital', 'hospital de cirurgia cardiaca', 'hospital de cirurgia cardíaca'],
    'hospitais pediátricos': ['hospital pediatrico', 'hospital pediátrico', 'hospitais pediatricos', 'hospital infantil', 'hospitais infantis', 'hospital da crianca', 'hospital da criança', 'hospital materno infantil', 'hospital pediatria', 'centro hospitalar infantil', 'hospital boldrini', 'hospital pequeno principe', 'hospital pequeno príncipe', 'hospital infantil sabara', 'hospital infantil sabará', 'hospital sao luiz infantil', 'hospital santa marcelina infantil'],
    'hospitais universitários': ['hospital universitario', 'hospital universitário', 'hospitais universitarios', 'hospital escola', 'hospital de ensino', 'hu hospital universitario', 'hospital das clinicas', 'hospital das clínicas', 'hc hospital de clinicas', 'hospital universidade', 'hospital faculdade de medicina', 'hospital ufrj', 'hospital usp', 'hospital unicamp', 'hospital ufmg', 'hospital ufsc', 'ebserh hospital'],
    'maternidades': ['maternidade', 'maternidades', 'hospital maternidade', 'hospital materno infantil', 'casa da mae', 'casa da mãe', 'hospital obstetrico', 'hospital obstétrico', 'centro obstetrico', 'centro obstétrico', 'maternidade escola', 'casa de parto', 'hospital de parto', 'maternidade pro matre', 'pro matre maternidade', 'maternidade santa joana', 'maternidade perinatal', 'maternidade sao luiz', 'maternidade são luiz'],
    'upas e prontos-socorros': ['upa', 'upas', 'unidade de pronto atendimento', 'pronto socorro', 'pronto-socorro', 'pronto atendimento', 'pronto-atendimento', 'centro de emergencia', 'centro de emergência', 'hospital de pronto socorro', 'pronto socorro municipal', 'pronto socorro infantil', 'pronto socorro adulto', 'unidade de emergencia', 'unidade de emergência', 'centro de pronto atendimento', 'pronto socorro 24h', 'pronto atendimento 24h', 'unidade pronto atendimento', 'unidade municipal pronto atendimento', 'pronto atendimento medico', 'pronto atendimento médico'],

    // ===== CLÍNICAS ESPECIALIZADAS =====
    'clínicas de neurocirurgia': ['neurocirurgia', 'neurocirurgião', 'neurocirurgiao', 'clinica de neurocirurgia', 'clínica de neurocirurgia', 'centro de neurocirurgia', 'instituto de neurocirurgia', 'consultorio de neurocirurgia', 'neurocirurgia funcional', 'neurocirurgia da coluna', 'neurocirurgia pediatrica', 'neurocirurgia pediátrica', 'neurocirurgia oncologica', 'neurocirurgia oncológica', 'neurocirurgia vascular', 'centro de cirurgia da coluna', 'instituto de coluna', 'cirurgia neurologica', 'cirurgia neurológica', 'instituto de neurologia e neurocirurgia'],
    'clínicas neurológicas': ['neurologia', 'neurologista', 'neurologistas', 'clinica de neurologia', 'clínica de neurologia', 'clinica neurologica', 'clínica neurológica', 'centro de neurologia', 'instituto de neurologia', 'consultorio de neurologia', 'neurologia clinica', 'neurologia infantil', 'neuropediatria', 'neuropediatra', 'centro de epilepsia', 'clinica de cefaleia', 'clínica de cefaleia', 'clinica de enxaqueca', 'centro de neurologia e neurocirurgia', 'clinica neuro', 'neurodiagnostico', 'neurofisiologia clinica', 'neurofisiologia clínica', 'eletroencefalograma clinica', 'centro de doencas neurologicas', 'centro de parkinson', 'centro de alzheimer', 'centro de esclerose multipla'],
    'clínicas de cardiologia': ['cardiologia', 'cardiologista', 'cardiologistas', 'clinica de cardiologia', 'clínica de cardiologia', 'clinica cardiologica', 'clínica cardiológica', 'centro de cardiologia', 'instituto de cardiologia', 'consultorio de cardiologia', 'consultório de cardiologia', 'centro cardiologico', 'centro cardiológico', 'cardio clinica', 'centro do coracao', 'centro do coração', 'clinica cardiovascular', 'centro de hemodinamica', 'centro de hemodinâmica', 'clinica de arritmia', 'eletrocardiograma clinica', 'ecocardiograma clinica', 'teste ergometrico clinica', 'holter clinica', 'mapa cardiologico clinica'],
    'clínicas de oncologia': ['oncologia', 'oncologista', 'oncologistas', 'clinica de oncologia', 'clínica de oncologia', 'clinica oncologica', 'clínica oncológica', 'centro de oncologia', 'instituto de oncologia', 'centro oncologico', 'centro oncológico', 'centro de tratamento oncologico', 'centro de quimioterapia', 'centro de radioterapia', 'clinica de quimioterapia', 'clinica de radioterapia', 'oncoclinica', 'oncoclínica', 'oncocentro', 'centro de hematologia e oncologia', 'cebrom', 'centro de cancer', 'centro de câncer'],
    'clínicas de oftalmologia': ['oftalmologia', 'oftalmologista', 'oftalmologistas', 'clinica de oftalmologia', 'clínica de oftalmologia', 'clinica oftalmologica', 'clínica oftalmológica', 'centro de oftalmologia', 'instituto de oftalmologia', 'consultorio de oftalmologia', 'consultório de oftalmologia', 'centro oftalmologico', 'centro oftalmológico', 'oftalmocenter', 'centro de olhos', 'clinica de olhos', 'clínica de olhos', 'hospital de olhos', 'centro especializado em olhos', 'cirurgia refrativa clinica', 'cirurgia de catarata clinica', 'centro de glaucoma', 'centro de retina', 'oftalmoclinica', 'oftalmoclínica'],
    'clínicas de dermatologia': ['dermatologia', 'dermatologista', 'dermatologistas', 'clinica de dermatologia', 'clínica de dermatologia', 'clinica dermatologica', 'clínica dermatológica', 'centro de dermatologia', 'instituto de dermatologia', 'consultorio de dermatologia', 'consultório de dermatologia', 'centro dermatologico', 'centro dermatológico', 'dermato clinica', 'dermatocenter', 'dermatologia estetica clinica', 'dermatologia clínica', 'tricologia clinica', 'centro de tratamento de pele', 'clinica de pele', 'clínica de pele'],
    'clínicas de pediatria': ['pediatria', 'pediatra', 'pediatras', 'clinica de pediatria', 'clínica de pediatria', 'clinica pediatrica', 'clínica pediátrica', 'centro de pediatria', 'consultorio de pediatria', 'consultório de pediatria', 'consultorio pediatrico', 'consultório pediátrico', 'centro pediatrico', 'centro pediátrico', 'pediatra clinica', 'pediatria clinica', 'centro infantil pediatria', 'centro de saude infantil', 'centro de saúde infantil', 'puericultura', 'consultorio de puericultura', 'pediatria neonatal'],
    'clínicas de ginecologia e obstetrícia': ['ginecologia', 'ginecologista', 'ginecologistas', 'obstetricia', 'obstetrícia', 'obstetra', 'clinica de ginecologia', 'clínica de ginecologia', 'clinica ginecologica', 'clínica ginecológica', 'clinica de ginecologia e obstetricia', 'centro de ginecologia', 'consultorio ginecologico', 'consultório ginecológico', 'consultorio de ginecologia', 'centro de saude da mulher', 'centro de saúde da mulher', 'clinica da mulher', 'clínica da mulher', 'centro de obstetricia', 'consultorio de obstetricia', 'pre natal clinica', 'pré natal clínica', 'gineco clinica', 'centro materno', 'centro especializado mulher'],
    'clínicas de urologia': ['urologia', 'urologista', 'urologistas', 'clinica de urologia', 'clínica de urologia', 'clinica urologica', 'clínica urológica', 'centro de urologia', 'instituto de urologia', 'consultorio de urologia', 'consultório de urologia', 'centro urologico', 'centro urológico', 'uro clinica', 'centro especializado em urologia', 'centro de andrologia', 'andrologia clinica', 'clinica de saude do homem', 'clínica de saúde do homem', 'centro de litotripsia', 'centro de saude masculina'],
    'clínicas de otorrinolaringologia': ['otorrinolaringologia', 'otorrino', 'otorrinos', 'otorrinolaringologista', 'clinica de otorrinolaringologia', 'clínica de otorrinolaringologia', 'clinica de otorrino', 'centro de otorrinolaringologia', 'consultorio de otorrino', 'consultório de otorrino', 'centro de otorrino', 'orl clinica', 'centro de ouvido nariz e garganta', 'centro de audicao', 'centro de audição', 'clinica de audiologia otorrino', 'centro de equilibrio otorrino', 'consultorio de orl'],
    'clínicas de endocrinologia': ['endocrinologia', 'endocrinologista', 'endocrinologistas', 'endocrino', 'clinica de endocrinologia', 'clínica de endocrinologia', 'clinica endocrinologica', 'clínica endocrinológica', 'centro de endocrinologia', 'consultorio de endocrinologia', 'consultório de endocrinologia', 'centro endocrinologico', 'endocrino clinica', 'centro de diabetes', 'clinica de diabetes', 'clínica de diabetes', 'centro de obesidade', 'clinica de obesidade', 'centro de tireoide', 'clinica de tireoide', 'clínica de tireoide', 'endocrinologia pediatrica clinica'],
    'clínicas de reumatologia': ['reumatologia', 'reumatologista', 'reumatologistas', 'clinica de reumatologia', 'clínica de reumatologia', 'clinica reumatologica', 'clínica reumatológica', 'centro de reumatologia', 'consultorio de reumatologia', 'consultório de reumatologia', 'instituto de reumatologia', 'centro reumatologico', 'reumato clinica', 'centro de doencas reumaticas', 'centro de doenças reumáticas', 'centro de fibromialgia', 'centro de artrite', 'centro de lupus', 'centro de osteoporose'],
    'clínicas de gastroenterologia': ['gastroenterologia', 'gastroenterologista', 'gastro', 'gastros', 'clinica de gastroenterologia', 'clínica de gastroenterologia', 'clinica gastro', 'centro de gastroenterologia', 'consultorio de gastroenterologia', 'consultório de gastroenterologia', 'centro de endoscopia', 'clinica de endoscopia', 'clinica de colonoscopia', 'centro de colonoscopia', 'centro do aparelho digestivo', 'instituto do aparelho digestivo', 'centro de hepatologia', 'hepatologia clinica', 'clinica de hepatologia', 'gastrocenter', 'gastroclinica'],
    'clínicas de pneumologia': ['pneumologia', 'pneumologista', 'pneumologistas', 'clinica de pneumologia', 'clínica de pneumologia', 'clinica pneumologica', 'clínica pneumológica', 'centro de pneumologia', 'consultorio de pneumologia', 'consultório de pneumologia', 'pneumo clinica', 'centro de doencas pulmonares', 'centro de doenças pulmonares', 'centro de espirometria', 'clinica de espirometria', 'centro do sono pneumologia', 'clinica do sono pneumologia', 'clinica de polissonografia', 'centro de oxigenoterapia', 'centro de asma', 'centro de dpoc'],
    'clínicas de nefrologia e hemodiálise': ['nefrologia', 'nefrologista', 'nefrologistas', 'clinica de nefrologia', 'clínica de nefrologia', 'centro de nefrologia', 'consultorio de nefrologia', 'consultório de nefrologia', 'hemodialise', 'hemodiálise', 'clinica de hemodialise', 'clínica de hemodiálise', 'centro de hemodialise', 'centro de hemodiálise', 'unidade de dialise', 'unidade de diálise', 'clinica de dialise', 'clínica de diálise', 'centro de dialise peritoneal', 'centro nefrologico', 'centro nefrológico', 'instituto do rim', 'centro do rim', 'cdr clinica de dialise', 'clinica renal', 'clínica renal'],
    'clínicas de radiologia e imagem': ['radiologia', 'clinica de radiologia', 'clínica de radiologia', 'centro de radiologia', 'centro de imagem', 'centro de diagnostico por imagem', 'centro de diagnóstico por imagem', 'imagem diagnostica', 'imagem diagnóstica', 'medicina diagnostica', 'medicina diagnóstica', 'centro de tomografia', 'centro de ressonancia', 'centro de ressonância', 'centro de ressonancia magnetica', 'centro de ultrassonografia', 'centro de ultrassom', 'centro de mamografia', 'centro de densitometria', 'centro de raio x', 'centro de raio-x', 'instituto de radiologia', 'instituto de imagem', 'clinica de imagem', 'clínica de imagem', 'centro radiologico', 'centro radiológico', 'radiomed', 'radioclinica', 'radioclínica', 'centro de medicina nuclear', 'medicina nuclear clinica'],
    'clínicas de vacinação': ['clinica de vacinacao', 'clínica de vacinação', 'clinica de vacinas', 'centro de vacinacao', 'centro de vacinação', 'centro de imunizacao', 'centro de imunização', 'casa de vacinas', 'imuniza', 'imunizacao clinica', 'vacinas particulares', 'vacinas e imunizacao', 'centro especializado em vacinas', 'centro de imunobiologicos', 'salaodevacinas', 'sala de vacinas particular', 'vaccine center', 'pasteur vacinas'],
    'clínicas de cirurgia plástica': ['cirurgia plastica', 'cirurgia plástica', 'cirurgiao plastico', 'cirurgião plástico', 'clinica de cirurgia plastica', 'clínica de cirurgia plástica', 'clinica de plastica', 'centro de cirurgia plastica', 'instituto de cirurgia plastica', 'consultorio de cirurgia plastica', 'consultório de cirurgia plástica', 'cirurgia plastica reparadora', 'cirurgia plástica reparadora', 'cirurgia plastica estetica', 'cirurgia plástica estética', 'centro de cirurgia estetica', 'cirurgia bariatrica clinica', 'cirurgia bariátrica clinica', 'mastologia cirurgia plastica', 'centro de mama plastica', 'cpre clinica plastica', 'clinica de plastica e estetica', 'centro de implante mamario'],
    'clínicas de reprodução humana': ['reproducao humana', 'reprodução humana', 'clinica de reproducao humana', 'clínica de reprodução humana', 'centro de reproducao humana', 'centro de reprodução humana', 'fertilizacao in vitro', 'fertilização in vitro', 'fiv', 'centro de fertilidade', 'clinica de fertilidade', 'clínica de fertilidade', 'instituto de reproducao', 'instituto de reprodução', 'medicina reprodutiva', 'centro de medicina reprodutiva', 'reproducao assistida', 'reprodução assistida', 'centro de reproducao assistida', 'banco de semen', 'banco de sêmen', 'banco de ovulos', 'banco de óvulos', 'inseminacao artificial clinica', 'inseminação artificial clínica', 'huntington reproducao', 'genesis reproducao'],
    'clínicas geriátricas': ['geriatria', 'geriatra', 'geriatras', 'clinica de geriatria', 'clínica de geriatria', 'clinica geriatrica', 'clínica geriátrica', 'centro de geriatria', 'consultorio de geriatria', 'consultório de geriatria', 'centro geriatrico', 'centro geriátrico', 'centro do idoso', 'centro especializado idoso', 'centro de gerontologia', 'gerontologia clinica', 'centro de cuidados ao idoso', 'centro de memoria', 'centro de memória', 'clinica do idoso', 'clínica do idoso'],
    'clínicas de dependência química': ['clinica de dependencia quimica', 'clínica de dependência química', 'clinica de recuperacao', 'clínica de recuperação', 'centro de recuperacao', 'centro de recuperação', 'comunidade terapeutica', 'comunidade terapêutica', 'clinica de reabilitacao quimica', 'clínica de reabilitação química', 'clinica de tratamento de dependentes', 'clinica de internacao para dependentes', 'centro de tratamento de drogas', 'centro de tratamento de alcoolismo', 'clinica de alcoolismo', 'clínica de alcoolismo', 'casa de recuperacao', 'casa de recuperação', 'centro terapeutico dependencia', 'fazenda terapeutica', 'instituto de recuperacao', 'instituto de recuperação', 'reabilitacao quimica', 'reabilitação química', 'desintoxicacao clinica', 'desintoxicação clínica', 'caps ad'],
    'bancos de sangue e hemocentros': ['banco de sangue', 'bancos de sangue', 'hemocentro', 'hemocentros', 'hemonucleo', 'hemonúcleo', 'centro de hematologia e hemoterapia', 'hemoterapia', 'centro de coleta de sangue', 'doacao de sangue', 'doação de sangue', 'pro sangue', 'pró sangue', 'hemorio', 'hemope', 'hemoes', 'hemominas', 'hemoba', 'hemosc', 'colsan', 'banco de sangue privado', 'instituto de hematologia', 'centro de transfusao', 'centro de transfusão'],

    // ===== DISTRIBUIDORAS HOSPITALARES =====
    'distribuidoras de medicamentos': ['distribuidora de medicamentos', 'distribuidoras de medicamentos', 'distribuidora farmaceutica', 'distribuidora farmacêutica', 'distribuidor farmaceutico', 'distribuidora de remedios', 'distribuidora de remédios', 'distribuidora de drogas', 'distribuidora de produtos farmaceuticos', 'distribuidora de produtos farmacêuticos', 'atacado farmaceutico', 'atacado de medicamentos', 'atacadista de medicamentos', 'comercio atacadista de medicamentos', 'comércio atacadista de medicamentos', 'comercio atacadista de produtos farmaceuticos', 'distribuidora de genericos', 'distribuidora de genéricos', 'distribuidora de medicamentos hospitalares', 'distribuidor de medicamentos especiais', 'distribuidora de medicamentos oncologicos', 'distribuidora de medicamentos oncológicos', 'distribuidora de vacinas', 'distribuidora de imunobiologicos', 'distribuidor de psicotropicos', 'distribuidora de manipulacao', 'profarma', 'panpharma', 'santa cruz distribuidora'],
    'distribuidoras de materiais hospitalares': ['distribuidora de materiais hospitalares', 'distribuidoras de materiais hospitalares', 'distribuidora de produtos hospitalares', 'distribuidor hospitalar', 'distribuidora hospitalar', 'distribuidora de material medico hospitalar', 'distribuidora de material médico hospitalar', 'distribuidora de produtos medico hospitalares', 'distribuidora de equipamentos hospitalares', 'distribuidor de equipamentos hospitalares', 'distribuidora de descartaveis hospitalares', 'distribuidora de descartáveis hospitalares', 'distribuidora de instrumentais cirurgicos', 'distribuidora de instrumentais cirúrgicos', 'distribuidora de luvas hospitalares', 'distribuidora de seringas', 'distribuidora de gazes e algodao', 'distribuidora de cateter', 'distribuidora de sondas', 'distribuidora de proteses hospitalares', 'distribuidora de orteses e proteses', 'distribuidora de implantes ortopedicos', 'distribuidora de oxigeno medicinal', 'distribuidora de oxigênio medicinal', 'distribuidora de mobiliario hospitalar', 'distribuidora de mobiliário hospitalar', 'comercio atacadista de produtos hospitalares', 'cremer hospitalar', 'cirurgica fernandes'],


    // ===== BELEZA =====
    'salões de beleza': ['salao de beleza', 'salão de beleza', 'salao', 'salão', 'saloes de beleza', 'salões de beleza', 'cabeleireiro', 'cabeleireira', 'cabelereiro', 'salao de cabeleireiro', 'salão de cabeleireiro', 'estetica e beleza', 'estética e beleza', 'casa de beleza', 'studio de beleza', 'estúdio de beleza', 'beauty studio', 'beauty salon', 'manicure', 'manicure e pedicure', 'depilacao', 'depilação', 'salao de depilacao', 'salão de depilação', 'estetica facial', 'estética facial', 'estetica corporal', 'estética corporal', 'design de sobrancelhas', 'sobrancelhas studio', 'micropigmentacao', 'micropigmentação', 'extensao de cilios', 'extensão de cílios', 'lash designer', 'cilios studio', 'cílios studio', 'salao unissex', 'salão unissex', 'salao feminino', 'salão feminino', 'instituto de beleza', 'centro de beleza', 'space beauty', 'casa do cabelo', 'studio hair', 'hair studio', 'hair salon'],
    'barbearias': ['barbearia', 'barbearias', 'barbeiro', 'barbeiros', 'barber shop', 'barbershop', 'barber', 'barbearia masculina', 'barbearia tradicional', 'barbearia vintage', 'barbearia retro', 'barbearia retrô', 'casa do barbeiro', 'casa do barber', 'sala do barbeiro', 'imperio da barba', 'império da barba', 'barbearia premium', 'barbearia gourmet', 'barbearia clube', 'barba clube', 'beard shop', 'gentleman barbearia', 'gentlemens barbearia', 'old school barbearia', 'barbearia old school', 'barbearia moderna', 'barbearia executiva', 'barbearia infantil', 'corte masculino barbearia', 'navalhada barbearia', 'navalha e tesoura', 'barbearia salao masculino', 'salao de barbearia', 'barbearia vip', 'barber lounge', 'barbearia lounge', 'mr barber', 'sr barbeiro', 'barbearia academia', 'casa da barba'],
    'estúdios de tatuagem': ['estudio de tatuagem', 'estúdio de tatuagem', 'estudios de tatuagem', 'estúdios de tatuagem', 'tatuagem', 'tattoo', 'tattoos', 'tattoo studio', 'tattoo shop', 'tatuador', 'tatuadora', 'tatuagem profissional', 'tatuagem artistica', 'tatuagem artística', 'piercing', 'piercer', 'studio de piercing', 'estudio de piercing', 'estúdio de piercing', 'tattoo e piercing', 'casa do tatuador', 'casa da tatuagem', 'tatuagem realista', 'tatuagem aquarela', 'tatuagem fineline', 'tatuagem black work', 'tatuagem blackwork', 'tatuagem old school', 'tatuagem oriental', 'tatuagem japonesa', 'tatuagem tribal', 'tatuagem geometrica', 'tatuagem geométrica', 'tatuagem minimalista', 'tatuagem colorida', 'cobertura de tatuagem', 'remocao de tatuagem', 'remoção de tatuagem', 'micropigmentacao tattoo', 'tattoo art', 'ink studio', 'ink shop', 'arte corporal'],
    'perfumarias': ['perfumaria', 'perfumarias', 'perfume', 'perfumes', 'casa de perfumes', 'casa do perfume', 'loja de perfumes', 'lojas de perfume', 'cosmeticos e perfumes', 'cosméticos e perfumes', 'perfumaria importada', 'perfume importado', 'perfumaria de luxo', 'perfumaria fina', 'perfume contratipo', 'perfumaria contratipo', 'perfume nacional', 'fragrancias', 'fragrâncias', 'casa das fragrancias', 'mundo dos perfumes', 'imperio dos perfumes', 'império dos perfumes', 'planeta perfume', 'jequiti perfumaria', 'natura perfumaria', 'avon perfumaria', 'boticario perfumaria', 'boticário perfumaria', 'eudora perfumaria', 'mahogany perfumaria', 'sephora perfumaria', 'mac cosmeticos perfumaria', 'perfumaria premium', 'perfumaria masculina', 'perfumaria feminina', 'perfumaria infantil', 'desodorantes loja perfumaria', 'sabonetes perfumaria', 'casa do aroma'],
    'lojas de cosméticos': ['cosmeticos', 'cosméticos', 'loja de cosmeticos', 'loja de cosméticos', 'lojas de cosméticos', 'casa de cosméticos', 'maquiagem', 'loja de maquiagem', 'lojas de maquiagem', 'casa da maquiagem', 'beauty store', 'beauty shop', 'casa da beleza', 'mundo da beleza', 'casa beauty', 'cosmeticos premium', 'cosmeticos importados', 'cosmeticos profissionais', 'maquiagem profissional', 'maquiagem importada', 'mac cosmeticos', 'sephora', 'natura cosmeticos', 'boticario cosmeticos', 'boticário cosméticos', 'eudora cosmeticos', 'avon cosmeticos', 'jequiti cosmeticos', 'racco cosmeticos', 'mary kay cosmeticos', 'maybelline loja', 'loreal loja', "l'oreal loja", 'cosmeticos veganos', 'cosmeticos naturais', 'cosmeticos organicos', 'cosmeticos orgânicos', 'casa do esmalte', 'esmalterias loja', 'cosmeticos coreanos', 'k beauty', 'casa de cosmetico capilar', 'cosmeticos capilares profissionais'],

    // ===== CONSTRUÇÃO CIVIL =====
    'materiais de construção': ['material de construcao', 'material de construção', 'materiais de construcao', 'materiais de construção', 'home center', 'homecenter', 'deposito de construcao', 'depósito de construção', 'deposito de materiais de construcao', 'depósito de materiais de construção', 'casa de construcao', 'casa de construção', 'casa do construtor', 'loja de construcao', 'loja de construção', 'loja de materiais de construcao', 'loja de materiais de construção', 'comercio de materiais de construcao', 'comércio de materiais de construção', 'comercial de construcao', 'comercial de construção', 'centro de construcao', 'centro de construção', 'mundo da construcao', 'mundo da construção', 'madeireira', 'leroy merlin', 'telhanorte', 'tend tudo', 'casa show', 'balaroti', 'quero quero', 'cassol', 'loja construcao', 'loja construção', 'loja material', 'loja materiais', 'loja constru', 'casa construcao', 'casa construção', 'casa material', 'casa materiais', 'comercial construcao', 'comercial construção', 'comercial material', 'comercial materiais', 'comercio construcao', 'comércio construção', 'comercio material', 'comercio materiais', 'centro construcao', 'centro construção', 'deposito material', 'depósito material', 'deposito materiais', 'depósito materiais'],
    'depósitos de materiais de construção': ['deposito de construcao', 'depósito de construção', 'deposito de materiais de construcao', 'depósito de materiais de construção', 'deposito de obra', 'depósito de obra', 'home center', 'homecenter', 'casa de construcao', 'casa de construção', 'casa do construtor', 'loja de construcao', 'loja de construção', 'comercial de construcao', 'comercial de construção', 'leroy merlin', 'telhanorte', 'balaroti', 'quero quero', 'cassol', 'tend tudo', 'casa show', 'deposito construcao', 'depósito construção', 'deposito material', 'depósito material', 'deposito materiais', 'depósito materiais', 'deposito obra', 'depósito obra', 'loja construcao', 'loja construção', 'loja material', 'loja materiais', 'casa construcao', 'casa construção', 'casa material', 'casa materiais', 'comercial construcao', 'comercial construção'],
    'construtoras': ['construtora', 'construtoras', 'construcao', 'construção', 'construcoes', 'construções', 'construcao civil', 'construção civil', 'empreiteira', 'empreiteiras', 'incorporadora', 'incorporadoras', 'incorporacao', 'incorporação', 'incorporacoes', 'incorporações', 'engenharia civil', 'engenharia e construcao', 'obras e servicos', 'edificacoes', 'edificações', 'construtora e incorporadora', 'obras civis', 'engenharia e empreendimentos', 'empreendimento imobiliario', 'empreendimento imobiliário', 'empreendimentos imobiliarios', 'empreendimentos imobiliários', 'incorporacao imobiliaria', 'incorporação imobiliária', 'obras e edificacoes', 'obras e edificações', 'engenharia construcao', 'engenharia construção', 'obra civil', 'reformas e construcoes', 'predial', 'edificios', 'edifícios', 'urbanismo', 'loteadora', 'loteamento', 'loteamentos', 'engenharia predial'],
    'empreiteiras': ['empreiteira', 'empreiteiras', 'empreiteira de obras', 'construcao civil', 'construção civil', 'obra', 'obras civis', 'subempreiteira', 'mao de obra para construcao', 'mão de obra para construção', 'empreitada', 'empreitada de obras', 'empresa de obras', 'prestadora de servicos para construcao', 'execucao de obras', 'execução de obras', 'gerenciadora de obras', 'gerenciamento de obras', 'construtora terceirizada', 'engenharia civil', 'servicos de engenharia', 'serviços de engenharia', 'reformas e construcao', 'mao de obra civil', 'empreiteira predial', 'empreiteira industrial'],
    'incorporadoras': ['incorporadora', 'incorporadoras', 'incorporacao', 'incorporação', 'incorporacao imobiliaria', 'empreendimento imobiliario', 'empreendimentos imobiliarios', 'empreendimento residencial', 'empreendimento comercial', 'incorporadora e construtora', 'construtora e incorporadora', 'desenvolvimento imobiliario', 'lancamento imobiliario', 'lançamento imobiliário', 'lancamentos imobiliarios', 'lancamento residencial', 'lancamento comercial', 'condominio em construcao', 'incorporadora de imoveis', 'incorporadora de imóveis', 'cyrela incorporadora', 'mrv incorporadora', 'gafisa incorporadora', 'tenda incorporadora', 'eztec incorporadora', 'helbor incorporadora', 'jhsf incorporadora', 'incorporadora de luxo', 'incorporadora de alto padrao', 'incorporadora de alto padrão', 'incorporadora minha casa minha vida', 'mcmv incorporadora', 'sbpe incorporadora', 'incorporadora vertical', 'incorporadora horizontal', 'condominio fechado incorporadora', 'incorporadora condominio', 'plano e plano incorporadora', 'tegra incorporadora', 'mitre incorporadora'],
    'lojas de pisos e azulejos': ['pisos', 'azulejos', 'ceramica', 'cerâmica', 'porcelanato', 'loja de pisos', 'loja de azulejos', 'loja de porcelanato', 'revestimentos cerâmicos', 'revestimentos ceramicos', 'pisos e revestimentos', 'pastilhas', 'pastilha de vidro', 'pisos laminados', 'piso laminado', 'piso vinilico', 'piso vinílico', 'piso de madeira', 'pisos vinílicos', 'porcelanato polido', 'porcelanato acetinado', 'casa do porcelanato', 'casa do azulejo', 'mundo dos pisos', 'rei do piso', 'império dos pisos', 'pisos premium', 'porcelanato premium', 'cerâmica e porcelanato', 'pisos e azulejos loja', 'piso ceramico', 'piso cerâmico', 'casa de revestimentos', 'revestimentos para parede', 'pisos para área externa', 'pisos antiderrapantes'],
    'lojas de tintas': ['tintas', 'loja de tintas', 'tinta', 'verniz', 'tintas e vernizes', 'tinta acrilica', 'tinta acrílica', 'tinta latex', 'tinta látex', 'tinta esmalte', 'tinta epoxi', 'tinta epóxi', 'tinta automotiva loja', 'tintas imobiliárias', 'tintas imobiliarias', 'tintas industriais', 'casa de tintas', 'casa da tinta', 'mundo das tintas', 'rei das tintas', 'império das tintas', 'tintas suvinil', 'tintas coral', 'tintas sherwin williams', 'tintas hidracor', 'tintas premium', 'tintas decorativas', 'tinta para parede', 'tinta para piso', 'tinta para madeira', 'massa corrida', 'massa acrilica', 'selador', 'fundo preparador', 'rolinho e pincel', 'tintometria', 'tintas spray', 'spray tinta'],
    'lojas de portas': ['portas', 'portas e janelas', 'portas de madeira', 'portas de aco', 'portas de aço', 'loja de portas', 'casa das portas', 'mundo das portas', 'rei das portas', 'porta blindada', 'porta de entrada', 'porta interna', 'porta de correr', 'porta camarão', 'porta camarao', 'porta pivotante', 'porta sanfonada', 'porta articulada', 'janelas', 'janela de aluminio', 'janela de alumínio', 'janela de madeira', 'esquadrias', 'esquadria de aluminio', 'porta de aluminio', 'porta de alumínio', 'porta de pvc', 'esquadrias pvc', 'porta laminada', 'porta de vidro', 'porta corta fogo', 'porta corta-fogo', 'janelas e portas loja', 'casa de esquadrias'],
    'marmorarias': ['marmoraria', 'marmorarias', 'marmore', 'mármore', 'granito', 'granitos', 'pedras decorativas', 'beneficiamento de marmore', 'beneficiamento de mármore', 'beneficiamento de granito', 'corte de marmore', 'corte de mármore', 'corte de granito', 'pia de marmore', 'pia de granito', 'bancada de granito', 'bancada de marmore', 'bancada de mármore', 'soleira de marmore', 'soleira de granito', 'rodape de marmore', 'rodapé de mármore', 'tampo de granito', 'tampo de marmore', 'serralheria de pedras', 'lavabo em marmore', 'escada de marmore', 'escada de granito', 'revestimento em marmore', 'revestimento em granito', 'marmoraria e granito', 'silestone marmoraria', 'quartzo marmoraria', 'pedras naturais marmoraria', 'marmore branco', 'marmore travertino', 'granito preto', 'granito branco', 'arte em pedras marmoraria', 'marmoraria sob medida'],
    'vidraçarias': ['vidracaria', 'vidraçaria', 'vidracarias', 'vidraçarias', 'vidracaria e espelhos', 'vidracaria e espelho', 'vidracaria espelhos', 'comercio de vidros', 'comércio de vidros', 'comercio de vidros e espelhos', 'box de vidro', 'box para banheiro', 'box blindex', 'blindex', 'vidro temperado', 'vidros temperados', 'porta de vidro', 'portas de vidro', 'janela de vidro', 'janelas de vidro', 'fachada de vidro', 'pele de vidro', 'cobertura de vidro', 'guarda corpo de vidro', 'guarda-corpo de vidro', 'corrimao de vidro', 'corrimão de vidro', 'sacada de vidro', 'envidracamento', 'envidraçamento', 'instalacao de vidros', 'instalação de vidros', 'troca de vidros', 'corte de vidros', 'beneficiamento de vidros', 'fechamento de sacada', 'kit box', 'vidracaria 24 horas', 'vidracaria 24h', 'vidracaria express'],
    'empresas de drywall': ['drywall', 'drywall instalacao', 'drywall instalação', 'gesso acartonado', 'instalador de drywall', 'instalacao de drywall', 'instalação de drywall', 'parede de drywall', 'forro de drywall', 'divisoria de drywall', 'divisória de drywall', 'construcao a seco', 'construção a seco', 'sistema drywall', 'placas de drywall', 'placa cimenticia drywall', 'placa cimentícia drywall', 'gesseiro drywall', 'aplicador de drywall', 'projeto drywall', 'reforma drywall', 'parede gesso acartonado', 'forro gesso acartonado', 'divisoria gesso acartonado', 'drywall acustico', 'drywall acústico', 'drywall corta fogo', 'drywall ru', 'drywall rf', 'sistemas construtivos a seco', 'empresa de drywall', 'empresas drywall', 'aplicacao de drywall', 'aplicação de drywall', 'placo drywall', 'knauf drywall', 'placo gesso', 'gesso liso drywall'],
    'gesseiros': ['gesseiro', 'gesseiros', 'gesso', 'forro de gesso', 'sanca de gesso', 'rebaixamento de gesso', 'drywall', 'drywall instalação', 'parede de drywall', 'forro drywall', 'forro de drywall', 'forro mineral', 'forro acústico', 'forro acustico', 'forro pvc', 'forro de pvc', 'sanca aberta', 'sanca fechada', 'sanca invertida', 'molduras de gesso', 'placas de gesso', 'gesso liso', 'gesso 3d', 'gesso decorativo', 'gesso acartonado', 'gesso acartonado drywall', 'parede divisória gesso', 'parede divisoria gesso', 'aplicador de gesso', 'instalador de drywall', 'serviço de gesso', 'servico de gesso', 'gesso premium', 'gesso e drywall', 'gesso para teto', 'gesso para parede', 'rebaixamento de teto'],
    'empresas de steel frame': ['steel frame', 'steel framing', 'light steel frame', 'lsf', 'construcao a seco', 'construção a seco', 'sistema steel frame', 'perfil steel frame', 'perfis metalicos leves', 'estrutura steel frame', 'casa em steel frame', 'obra em steel frame', 'steel frame brasil', 'aco galvanizado', 'aço galvanizado', 'estruturas leves', 'perfilados', 'drywall steel frame', 'industrializado a seco', 'painel osb', 'placa cimenticia', 'placa cimentícia', 'wood frame e steel frame', 'frame metalico', 'frame metálico', 'engenharia steel frame'],
    'construtoras de pré-moldado': ['pre-moldado', 'pre moldado', 'pré-moldado', 'pré moldado', 'artefatos de concreto', 'lajes', 'pre-fabricado', 'pré-fabricado', 'concreto pre-moldado', 'concreto pré-moldado', 'vigas pre-moldadas', 'pilares pre-moldados', 'painel pre-moldado', 'painéis pre-moldados', 'estrutura pre-moldada', 'galpão pre-moldado', 'galpao pre-moldado', 'obra pre-moldada', 'industrializado', 'sistema construtivo', 'fabricante pre-moldado', 'construtora pre-moldado', 'engenharia pre-moldados', 'estruturas de concreto', 'concreto armado'],
    'empresas de contêineres e módulos': ['container', 'contêiner', 'containers', 'contêineres', 'modulo habitacional', 'módulo habitacional', 'construcao modular', 'construção modular', 'fabrica de containers', 'fábrica de contêineres', 'container habitacional', 'container comercial', 'container escritorio', 'container escritório', 'container reefer', 'container dry', 'container maritimo', 'container marítimo', 'container customizado', 'container adaptado', 'locacao de containers', 'locação de contêineres', 'venda de containers', 'venda de contêineres', 'modulo pre-fabricado', 'módulo pré-fabricado', 'modulos pre-fabricados', 'módulos pré-fabricados', 'obra modular', 'sistema modular', 'industria de containers', 'indústria de contêineres', 'fabricante de containers', 'reforma de container', 'transporte de containers', 'container para canteiro', 'banheiro container', 'vestiario container', 'vestiário container', 'container habitacao', 'container habitação'],
    'módulos habitacionais': ['modulo habitacional', 'módulo habitacional', 'modulos pre-fabricados', 'módulos pré-fabricados', 'construcao modular', 'construção modular', 'casa modular', 'habitacao modular', 'habitação modular', 'unidade movel', 'unidade móvel', 'bungalow', 'escritorio movel', 'escritório móvel', 'quiosque modular', 'loja container', 'loja de container', 'casa pre-fabricada', 'casa pré-fabricada', 'modulo comercial', 'módulo comercial', 'modulo industrial', 'módulo industrial', 'estrutura modular', 'obra modular', 'construcao industrializada', 'construção industrializada', 'housing modular', 'container residencial', 'modulo sanitario', 'módulo sanitário', 'modulo de vestiario', 'módulo de vestiário'],
    'cobertura plana': ['cobertura plana', 'telhado plano', 'laje plana', 'cobertura em laje', 'telhado invertido', 'cobertura terrace', 'terraço', 'cobertura impermeabilizada', 'laje impermeabilizada', 'construcao laje plana', 'construção laje plana', 'edificio cobertura plana', 'edifício cobertura plana', 'telhado sem inclinacao', 'telhado sem inclinação', 'cobertura sem telha', 'cobertura hidro', 'cobertura verde', 'green roof', 'cobertura jardim', 'laje cobertura', 'cobertura concreto', 'cobertura plana predial', 'cobertura plana industrial', 'cobertura plana comercial', 'impermeabilizacao cobertura', 'impermeabilização cobertura', 'drenagem cobertura plana', 'manta asfaltica cobertura', 'manta asfáltica cobertura', 'cobertura plana acessivel', 'cobertura plana acessível'],
    'construção metálica': ['construcao metalica', 'construção metálica', 'estrutura metalica', 'estruturas metalicas', 'estrutura metálica', 'estruturas metálicas', 'galpao metalico', 'galpão metálico', 'edificacao metalica', 'edificação metálica', 'pre-fabricado metalico', 'pré-fabricado metálico', 'pre fabricado metalico', 'metalurgica', 'metalúrgica', 'metalfer', 'metalica', 'metálica', 'engenharia metalica', 'engenharia metálica', 'steel frame', 'steel building', 'aco estrutural', 'aço estrutural', 'construtora metalica', 'construtora metálica', 'montagem industrial', 'caldeiraria', 'serralheria industrial', 'obra metalica', 'obra metálica', 'sistema metalico', 'sistema metálico'],
    'construção em madeira': ['construcao em madeira', 'construção em madeira', 'casa de madeira', 'edificio de madeira', 'edifício de madeira', 'estrutura de madeira', 'madeira laminada colada', 'madeira lamelada colada', 'glulam', 'cross laminated timber', 'clt madeira', 'madeira engenheirada', 'construcao madeira macica', 'construção madeira maciça', 'galpao de madeira', 'galpão de madeira', 'casa madeira', 'estrutura madeira', 'sistema construtivo madeira', 'obra em madeira', 'casa madeira laminada', 'construcao sustentavel madeira', 'construção sustentável madeira', 'arquitetura madeira', 'madeira construcao civil', 'madeira construção civil', 'industria construcao madeira', 'indústria construção madeira', 'casa pre fabricada madeira', 'casa pré fabricada madeira', 'casa wood frame madeira', 'casa timber frame', 'estrutura timber frame', 'construcao pesada madeira', 'construção pesada madeira', 'charpente', 'carpintaria construcao', 'carpintaria construção'],
    'wood frame': ['wood frame', 'wood framing', 'casa wood frame', 'construcao wood frame', 'construção wood frame', 'sistema wood frame', 'casa estrutura madeira', 'casa pre fabricada wood frame', 'casa pré fabricada wood frame', 'construcao leve madeira', 'construção leve madeira', 'frame de madeira', 'casa madeira leve', 'estrutura wood frame', 'parede wood frame', 'casa wood frame brasil', 'construcao wood frame brasil', 'construção wood frame brasil', 'madeira wood frame', 'painel osb wood frame', 'placa osb construcao', 'placa osb construção', 'sistema construtivo wood frame', 'timber frame', 'casa timber frame', 'construcao timber', 'construção timber', 'wood frame house', 'casa estrutura leve madeira', 'construcao madeira estrutural', 'construção madeira estrutural', 'casa painel madeira', 'sistema wood frame residencial'],
    'light steel frame': ['light steel frame', 'lsf construcao', 'lsf construção', 'steel frame leve', 'steel frame residencial', 'casa steel frame', 'sistema steel frame', 'construcao steel frame', 'construção steel frame', 'light steel framing', 'casa lsf', 'casa light steel frame', 'construcao lsf', 'construção lsf', 'estrutura leve aco', 'estrutura leve aço', 'steel frame brasil', 'steel frame leve residencial', 'perfil steel frame leve', 'drywall steel frame', 'placa cimenticia steel frame', 'construcao leve steel', 'construção leve steel', 'casa perfil metalico leve', 'casa perfil metálico leve', 'industrializado steel frame', 'construcao steel frame leve', 'construção steel frame leve', 'light gauge steel framing', 'cold formed steel framing', 'steel frame casa', 'casa estrutura steel frame', 'steel frame leve comercial'],
    'gelaterias': ['gelateria', 'gelato artesanal', 'sorvete italiano', 'gelato italiano', 'gelateria artesanal', 'sorvete gelato', 'gelato gourmet', 'gelateria gourmet', 'loja de gelato', 'fabrica de gelato', 'fábrica de gelato', 'artesanal gelato', 'massa gelato', 'base gelato', 'maquina gelato', 'máquina gelato', 'cremoso gelato', 'sorbetto', 'gelato na pedra', 'gelato tradicional', 'gelato cream', 'creme gelato', 'pasta gelato', 'produtos para gelateria', 'insumos gelateria', 'curso gelato', 'treinamento gelato', 'showcase gelato', 'vitrine gelato', 'conservadora gelato', 'equipamento gelateria', 'maquina de gelato', 'máquina de gelato', 'gelato soft', 'display gelato', 'expositor gelato', 'banca gelato', 'carrinho gelato', 'picole italiano', 'picolé italiano', 'sorvete artesanal italiano', 'gelato doce', 'gelato salgado', 'fornitura gelato'],
    'esquadrias': ['esquadria', 'esquadrias', 'esquadrias aluminio', 'esquadrias alumínio', 'esquadrias metalicas', 'esquadrias metálicas', 'esquadrias madeira', 'esquadrias pvc', 'esquadrias de aluminio', 'esquadrias de alumínio', 'esquadrias de madeira', 'esquadrias de pvc', 'esquadrias de ferro', 'janelas esquadrias', 'portas esquadrias', 'caixilhos', 'caixilho', 'esquadria predial', 'esquadria residencial', 'esquadria comercial', 'esquadria industrial', 'esquadria sob medida', 'fabrica de esquadrias', 'fábrica de esquadrias', 'industria de esquadrias', 'indústria de esquadrias', 'esquadria brasil', 'porta janela esquadria', 'janela porta esquadria', 'esquadria construcao', 'esquadria construção', 'loja de esquadrias', 'comercio de esquadrias', 'comércio de esquadrias', 'representante esquadrias', 'distribuidor esquadrias', 'instalacao esquadrias', 'instalação esquadrias', 'manutencao esquadrias', 'manutenção esquadrias', 'acessorios esquadrias', 'acessórios esquadrias'],
    'sistemas de incêndio': ['sistema de incendio', 'sistema de incêndio', 'extintores', 'bombeiro civil', 'combate a incendio', 'combate a incêndio', 'prevenção contra incêndio', 'prevencao contra incendio', 'projetos de incendio', 'projeto de incêndio', 'avcb', 'clcb', 'clcb cb', 'sprinkler', 'sprinklers', 'chuveiro automático', 'chuveiro automatico', 'detecção de incêndio', 'deteccao de incendio', 'alarme de incêndio', 'alarme de incendio', 'central de alarme de incêndio', 'sinalização de emergência', 'sinalizacao de emergencia', 'iluminação de emergência', 'iluminacao de emergencia', 'hidrantes', 'sistema hidrantes', 'mangueira de incêndio', 'mangueira de incendio', 'recarga de extintores', 'manutenção de extintores', 'manutencao de extintores', 'recarga extintor po quimico', 'extintor co2', 'extintor pó químico', 'porta corta fogo sistema', 'projetos avcb', 'engenharia de incêndio', 'engenharia de incendio', 'consultoria de incendio'],
    'engenharias': ['engenharia', 'engenharias', 'empresa de engenharia', 'consultoria em engenharia', 'consultoria de engenharia', 'projeto de engenharia', 'projetos de engenharia', 'engenharia civil', 'engenharia eletrica', 'engenharia elétrica', 'engenharia mecanica', 'engenharia mecânica', 'engenharia hidraulica', 'engenharia hidráulica', 'engenharia sanitaria', 'engenharia sanitária', 'engenharia ambiental', 'engenharia de seguranca do trabalho', 'engenharia de segurança do trabalho', 'engenharia de producao', 'engenharia estrutural', 'calculo estrutural', 'cálculo estrutural', 'projeto estrutural', 'engenharia consultiva', 'engenheiro civil', 'engenheiro consultor', 'gerenciamento de obras engenharia', 'fiscalizacao de obras engenharia', 'fiscalização de obras', 'laudo tecnico engenharia', 'laudo técnico engenharia', 'art engenharia', 'crea engenharia', 'engenharia eletronica', 'engenharia eletrônica', 'engenharia automacao', 'engenharia de automacao', 'engenharia de telecomunicacoes', 'projeto eletrico engenharia', 'projeto hidraulico engenharia', 'projeto estrutural calculo', 'engenharia geotecnica', 'engenharia geotécnica', 'sondagem engenharia', 'gestao de projetos engenharia'],

    // ===== FERRAGENS E FERRAMENTAS =====
    'ferramentas': ['ferramentas', 'loja de ferramentas', 'lojas de ferramentas', 'casa das ferramentas', 'mundo das ferramentas', 'imperio das ferramentas', 'império das ferramentas', 'distribuidora de ferramentas', 'ferramentaria', 'casa de ferragens e ferramentas', 'ferramentas eletricas', 'ferramentas elétricas', 'ferramentas manuais', 'ferramentas pneumaticas', 'ferramentas pneumáticas', 'ferramentas hidraulicas', 'ferramentas profissionais', 'ferramentas industriais', 'ferramentas para mecanica', 'ferramentas para marcenaria', 'ferramentas para serralheria', 'ferramentas para construcao', 'ferramentas para construção', 'maquinas e ferramentas', 'máquinas e ferramentas', 'casa do parafuso e ferramentas', 'tramontina ferramentas', 'bosch ferramentas', 'makita ferramentas', 'dewalt ferramentas', 'stanley ferramentas', 'vonder ferramentas', 'gedore ferramentas', 'tigre ferramentas', 'esmerilhadeira loja', 'parafusadeira loja', 'furadeira loja', 'serra circular loja ferramentas', 'martelete loja ferramentas', 'lixadeira loja ferramentas', 'kit ferramentas', 'maleta de ferramentas', 'loja de ferramentas profissionais'],
    'ferragens': ['ferragem', 'ferragens', 'parafusos', 'parafuso', 'dobradicas', 'dobradiças', 'fechaduras', 'fechadura', 'cadeados', 'cadeado', 'casa de ferragens', 'loja de ferragens', 'mundo das ferragens', 'rei das ferragens', 'império das ferragens', 'depósito de ferragens', 'deposito de ferragens', 'ferragens e parafusos', 'ferragens em geral', 'ferragens para móveis', 'ferragens para moveis', 'ferragens para construção', 'ferragens para construcao', 'porca', 'arruela', 'rebite', 'rebites', 'chumbador', 'chumbadores', 'parafuso autobrocante', 'parafuso sextavado', 'fixadores', 'puxadores', 'puxador', 'maçaneta', 'macaneta', 'corrediças', 'corredicas', 'trincos', 'fecho', 'fechos'],
    'lojas de ferragens': ['ferragens', 'ferragem', 'casa de ferragens', 'comercial de ferragens', 'loja de ferragens', 'ferragista', 'ferragens e ferramentas', 'parafusos e ferragens', 'parafusos', 'porcas e parafusos', 'ferragens em geral', 'ferragens para construcao', 'ferragens para moveis', 'dobradicas', 'fechaduras', 'cadeados', 'puxadores', 'ferragens predial', 'ferragens industrial', 'rebites', 'arruelas', 'pregos', 'buchas', 'parafusos especiais', 'fixadores', 'ferragens hidraulicas', 'ferragens eletricas', 'corrediças', 'trincos', 'ferragens automotivas', 'depósito de ferragens', 'distribuidora de ferragens'],
    'lojas de ferramentas': ['ferramentas', 'ferragem', 'ferragens', 'loja de ferramentas', 'casa das ferramentas', 'casa de ferramentas', 'ferramentaria', 'loja de ferragens', 'casa do parafuso', 'parafusos e ferragens', 'ferramentas eletricas', 'ferramentas elétricas', 'ferramentas manuais', 'ferramentas profissionais', 'ferramentas industriais', 'ferramentas para construcao', 'ferramentas para construção', 'maquinas e ferramentas', 'máquinas e ferramentas', 'ferramentas pneumaticas', 'ferramentas pneumáticas', 'loja de ferramentas eletricas', 'centro de ferramentas', 'rede ferragens', 'mundo das ferramentas', 'super ferramentas'],
    'chaveiros': ['chaveiro', 'chaveiros', 'chaveiraria', 'chaves', 'casa do chaveiro', 'casa das chaves', 'mundo das chaves', 'chaveiro 24h', 'chaveiro 24 horas', 'chaveiro automotivo', 'chaveiro residencial', 'chaveiro predial', 'chaveiro comercial', 'copia de chaves', 'cópia de chaves', 'duplicacao de chaves', 'duplicação de chaves', 'chaves codificadas', 'chaves automotivas', 'chaves codificadas automotivas', 'chave canivete', 'chave codificada', 'chave presencial', 'chaveiro presencial', 'chaveiro emergencial', 'chaveiro especializado', 'chaveiro com fechaduras', 'fechaduras chaveiro', 'fechadura digital chaveiro', 'fechadura eletronica chaveiro', 'cofre chaveiro', 'abertura de portas chaveiro', 'abertura de carros chaveiro', 'abertura de cofres chaveiro', 'troca de segredo chaveiro', 'chaveiro motos', 'chaveiro caminhoes', 'chaveiro caminhões', 'chaveiro express', 'chaveiro popular', 'chave gold chaveiro', 'chave tetra chaveiro', 'chave yale chaveiro'],

    // ===== ELÉTRICA E ENERGIA =====
    'lojas de materiais elétricos': ['materiais eletricos', 'materiais elétricos', 'material eletrico', 'material elétrico', 'eletrica', 'elétrica', 'componentes eletricos', 'componentes elétricos', 'loja de material eletrico', 'casa do eletricista', 'casa da eletrica', 'eletro material', 'fios e cabos', 'fios e cabos eletricos', 'iluminacao e eletrica', 'iluminação e elétrica', 'lampadas e luminarias', 'lâmpadas e luminárias', 'disjuntores', 'quadros eletricos', 'tomadas e interruptores', 'distribuidor de material eletrico', 'atacado de material eletrico', 'rede eletrica', 'comercio de eletrica', 'instalacoes eletricas materiais', 'condulete', 'eletroduto'],
    'instaladores elétricos': ['instalador eletrico', 'instalador elétrico', 'eletricista', 'instalacao eletrica', 'instalação elétrica', 'servicos eletricos', 'serviços elétricos', 'manutencao eletrica', 'manutenção elétrica', 'eletricista predial', 'eletricista industrial', 'eletricista residencial', 'instalador de quadros eletricos', 'instalador de paineis eletricos', 'reparos eletricos', 'projetos eletricos', 'engenharia eletrica', 'engenharia elétrica', 'spda', 'aterramento', 'cabeamento eletrico', 'rede eletrica', 'instalador de geradores', 'instalador de no break', 'eletrotecnico', 'eletrotécnico', 'empresa de eletrica'],
    'empresas de manutenção elétrica': ['manutencao eletrica', 'manutenção elétrica', 'eletricista', 'manutencao eletrica predial', 'manutenção elétrica predial', 'eletricista predial empresa', 'servicos eletricos prediais', 'serviços elétricos prediais', 'serviço elétrico industrial', 'manutenção elétrica industrial', 'manutencao eletrica industrial', 'eletricista industrial', 'eletricista predial', 'instalações elétricas', 'instalacoes eletricas', 'projeto elétrico', 'projeto eletrico', 'laudo elétrico', 'laudo eletrico', 'nr 10', 'nr-10', 'spda', 'spda para-raios', 'sistema de aterramento', 'aterramento elétrico', 'quadros elétricos', 'quadros eletricos', 'painéis elétricos', 'paineis eletricos', 'subestação elétrica', 'subestacao eletrica', 'subestação industrial', 'energia para indústria', 'energia para industria', 'manutenção preventiva elétrica', 'manutenção corretiva elétrica', 'eletricista 24 horas', 'plantão elétrico', 'plantao eletrico', 'manutenção predial elétrica', 'serviço elétrico residencial empresa'],
    'empresas de engenharia elétrica': ['engenharia', 'engenharia eletrica', 'projeto eletrico', 'instalacoes eletricas', 'projeto de eletrica', 'projeto elétrico industrial', 'engenharia de instalacoes eletricas', 'instalacoes eletricas industriais', 'projeto eletrico predial', 'eletrica predial projeto', 'engenheiro eletricista empresa'],
    'montadores de painel elétrico': ['painel eletrico', 'quadro eletrico', 'montagem de paineis', 'paineis eletricos industriais', 'painéis elétricos industriais', 'ccm montagem', 'quadro de comando', 'quadro de distribuicao', 'paineis de comando', 'quadro de forca', 'quadro de força', 'montagem eletrica industrial'],
    'lojas de iluminação': ['iluminacao', 'iluminação', 'luminarias', 'luminárias', 'lustres', 'led', 'casa de iluminação', 'casa da iluminação', 'casa da luz', 'mundo da iluminação', 'rei da iluminação', 'império da iluminação', 'loja de luminárias', 'loja de lustres', 'loja de iluminação', 'lustres e luminárias', 'lampadas', 'lâmpadas', 'lampada led', 'lâmpada led', 'spot led', 'plafon', 'arandela', 'arandelas', 'pendente', 'pendentes', 'iluminação decorativa', 'iluminacao decorativa', 'iluminação residencial', 'iluminação comercial', 'fitas led', 'fita led', 'iluminação automotiva', 'iluminação de jardim', 'spot embutido', 'lustre cristal', 'iluminação premium'],
    'lojas de lustres e luminárias': ['lustres', 'luminarias', 'luminárias', 'loja de lustres', 'loja de luminarias', 'loja de luminárias', 'casa dos lustres', 'casa das luminarias', 'mundo dos lustres', 'mundo da iluminacao', 'mundo da iluminação', 'rei dos lustres', 'iluminacao decorativa', 'iluminação decorativa', 'loja de iluminacao', 'loja de iluminação', 'comercio de lustres', 'lustres de cristal', 'pendentes decorativos', 'arandelas', 'plafons', 'spots de iluminacao', 'iluminacao residencial', 'iluminação residencial', 'iluminacao comercial', 'iluminação comercial', 'lustre led', 'luminaria led', 'luminária led', 'iluminacao led', 'iluminação led', 'casa da iluminacao', 'casa da iluminação', 'loja de abajur', 'abajures', 'lampadas decorativas', 'lâmpadas decorativas'],

    // ===== AUTOMOTIVO =====
    'autopeças': ['autopecas', 'autopeças', 'auto pecas', 'auto peças', 'pecas automotivas', 'peças automotivas', 'auto center', 'pecas para carros', 'peças para carros', 'pecas para veiculos', 'peças para veículos', 'loja de autopecas', 'casa de autopecas', 'pecas para motos', 'peças para motos', 'autopeca multimarcas', 'autopeças multimarcas', 'pecas originais', 'peças originais', 'pecas e acessorios', 'peças e acessórios', 'centro automotivo', 'pecas para caminhao', 'peças para caminhão', 'pecas para onibus', 'peças para ônibus', 'pecas pesadas', 'peças pesadas', 'pecas usadas', 'peças usadas', 'desmanche', 'ferro velho automotivo'],
    'distribuidores de autopeças': ['distribuidora de autopecas', 'distribuidora de autopeças', 'atacado de autopecas', 'atacado de autopeças', 'pecas automotivas atacado', 'peças automotivas atacado', 'distribuidor de pecas', 'distribuidor de peças', 'atacadista de autopecas', 'atacadista de autopeças', 'pecas automotivas distribuidor', 'distribuidora de pecas para veiculos', 'distribuidor de pecas pesadas', 'distribuidora de pecas para caminhao', 'distribuidor de pecas para motos', 'representante de autopecas', 'central de autopecas', 'rede de autopecas', 'fornecedor de autopecas', 'pecas multimarcas atacado', 'distribuidora de pecas originais', 'pecas para revenda', 'distribuidor de pecas eletricas automotivas', 'distribuidora de filtros', 'distribuidora de oleos lubrificantes', 'pecas e acessorios atacado', 'atacadista de pecas para veiculos', 'central de distribuicao de pecas', 'distribuidor de pecas para oficina', 'pecas para oficina atacado', 'pecas para revenda atacado', 'autopecas para lojistas', 'distribuidor de autopecas', 'distribuidores de autopecas', 'distribuidoras de autopecas'],
    'distribuidores de acessórios automotivos': ['distribuidora de acessorios automotivos', 'distribuidora de acessórios automotivos', 'distribuidor de acessorios automotivos', 'distribuidores de acessorios automotivos', 'atacado de acessorios automotivos', 'atacadista de acessorios automotivos', 'acessorios automotivos atacado', 'acessorios para veiculos atacado', 'distribuidora de acessorios para carros', 'distribuidora de acessorios para motos', 'acessorios automotivos', 'acessórios automotivos', 'acessorios para veiculos', 'acessórios para veículos', 'auto acessorios', 'auto acessórios', 'distribuidora de auto acessorios', 'distribuidor de auto acessorios', 'distribuidora de som automotivo', 'som automotivo atacado', 'distribuidora de pneus e acessorios', 'distribuidora de tapetes automotivos', 'distribuidora de capas automotivas', 'distribuidora de rodas e acessorios', 'distribuidora de acessorios e pecas', 'distribuidora de produtos automotivos', 'distribuidor de produtos automotivos', 'atacado de auto acessorios', 'acessorios automotivos para revenda', 'distribuidora de insulfilm', 'distribuidora de alarmes automotivos', 'distribuidora de multimidia automotiva', 'distribuidora de acessorios off road', 'distribuidora de estetica automotiva', 'atacado de estetica automotiva', 'distribuidora automotiva'],
    'distribuidores de acessorios automotivos': ['distribuidora de acessorios automotivos', 'distribuidora de acessórios automotivos', 'distribuidor de acessorios automotivos', 'distribuidores de acessorios automotivos', 'atacado de acessorios automotivos', 'atacadista de acessorios automotivos', 'acessorios automotivos atacado', 'acessorios para veiculos atacado', 'distribuidora de acessorios para carros', 'distribuidora de acessorios para motos', 'acessorios automotivos', 'acessórios automotivos', 'acessorios para veiculos', 'acessórios para veículos', 'auto acessorios', 'auto acessórios', 'distribuidora de auto acessorios', 'distribuidor de auto acessorios', 'distribuidora de som automotivo', 'som automotivo atacado', 'distribuidora de pneus e acessorios', 'distribuidora de tapetes automotivos', 'distribuidora de capas automotivas', 'distribuidora de rodas e acessorios', 'distribuidora de acessorios e pecas', 'distribuidora de produtos automotivos', 'distribuidor de produtos automotivos', 'atacado de auto acessorios', 'acessorios automotivos para revenda', 'distribuidora de insulfilm', 'distribuidora de alarmes automotivos', 'distribuidora de multimidia automotiva', 'distribuidora de acessorios off road', 'distribuidora de estetica automotiva', 'atacado de estetica automotiva', 'distribuidora automotiva'],
    'autopeças de vans e utilitários': ['autopecas van', 'autopeças van', 'pecas utilitarios', 'peças utilitários', 'pecas van', 'peças van', 'autopecas utilitarios', 'autopeças utilitários', 'pecas para van', 'peças para van', 'pecas para utilitarios', 'peças para utilitários', 'van pecas', 'utilitario pecas', 'utilitário peças', 'pecas para furgao', 'peças para furgão', 'pecas sprinter', 'pecas ducato', 'pecas master', 'pecas iveco daily', 'pecas hr', 'pecas bongo', 'pecas kombi', 'pecas fiorino', 'pecas saveiro', 'pecas strada', 'pecas montana', 'pecas oroch', 'pecas l200', 'pecas hilux'],
    'autopeças de importados': ['autopecas', 'autopeças', 'autopecas importados', 'pecas importadas', 'pecas carro importado', 'autopecas importadas', 'pecas para importados', 'import car parts', 'autopecas import', 'import car pecas', 'pecas para importado', 'pecas de luxo', 'pecas premium automotivas', 'pecas para veiculos importados', 'autopecas premium importadas'],
    'e-commerce de peças automotivas': ['ecommerce autopecas', 'pecas automotivas online', 'loja virtual autopecas', 'autopecas online', 'pecas online', 'autopecas ecommerce', 'pecas online loja', 'site de pecas automotivas', 'loja virtual de autopecas', 'site de pecas para carro'],
    'oficinas mecânicas': ['oficina mecanica', 'oficina mecânica', 'oficinas mecanicas', 'auto center', 'autocenter', 'funilaria', 'funilaria e pintura', 'mecanica automotiva', 'mecânica automotiva', 'mecanico', 'mecânico', 'mecanica de carros', 'oficina automotiva', 'oficina de motos', 'mecanica de motos', 'oficina de caminhoes', 'oficina de caminhões', 'mecanica diesel', 'mecânica diesel', 'centro automotivo', 'auto eletrica', 'auto elétrica', 'eletrica automotiva', 'elétrica automotiva', 'oficina multimarcas', 'oficina especializada', 'mecanica geral', 'mecanica preventiva', 'manutencao automotiva', 'manutenção automotiva', 'troca de oleo', 'alinhamento e balanceamento', 'oficina credenciada'],
    'funilarias e pinturas': ['funilaria', 'funilarias', 'lanternagem', 'pintura automotiva', 'funilaria e pintura', 'oficina de funilaria', 'oficina de pintura', 'martelinho de ouro', 'reparo de lataria', 'reparo automotivo', 'pintura de carros', 'pintura veicular', 'recuperacao de veiculos', 'estufa de pintura', 'cabine de pintura', 'pintura express', 'funilaria express', 'funileiro', 'lanterneiro', 'pintor automotivo', 'restauracao de veiculos', 'reparacao automotiva', 'recuperadora de veiculos', 'centro automotivo', 'oficina automotiva', 'reparo de carroceria', 'pintura de moto', 'funilaria de motos', 'pintura geral automotiva', 'pintura especial automotiva', 'colisão e pintura', 'centro de reparos'],
    'auto elétricas': ['auto eletrica', 'eletrica automotiva', 'eletricista automotivo', 'autoeletrica', 'autoelétrica', 'eletrica veicular', 'elétrica veicular', 'eletricista de carros', 'eletrica de veiculos'],
    'borracharias': ['borracharia', 'borracharias', 'borracheiro', 'pneus', 'pneu', 'loja de pneus', 'centro de pneus', 'comercio de pneus', 'borracharia 24 horas', 'borracharia movel', 'pneus novos', 'pneus usados', 'pneus remoldados', 'recauchutagem', 'recapagem', 'recapadora', 'alinhamento e balanceamento', 'alinhamento de pneus', 'balanceamento de rodas', 'troca de pneus', 'conserto de pneus', 'reparo de pneus', 'pneus para caminhao', 'pneus para carro', 'pneus de moto', 'distribuidora de pneus', 'autocenter pneus', 'centro automotivo pneus', 'borracharia automotiva', 'cambio de pneus', 'rodas e pneus', 'borracharia caminhão'],
    'lojas de pneus': ['pneus', 'borracharia', 'borracharias', 'recapagem', 'recauchutagem', 'loja de pneus', 'centro de pneus', 'pneu', 'pneus novos', 'pneus usados', 'pneus remoldados', 'pneus para carros', 'pneus para caminhao', 'pneus para caminhão', 'pneus para motos', 'centro automotivo de pneus', 'auto pneus', 'super pneus', 'distribuidora de pneus', 'comercio de pneus', 'comércio de pneus', 'rede de pneus', 'pneus michelin', 'pneus pirelli', 'pneus goodyear', 'pneus continental', 'pneus bridgestone', 'alinhamento balanceamento pneus', 'troca de pneus', 'instalacao de pneus'],
    'lojas de rodas esportivas': ['rodas esportivas', 'roda esportiva', 'loja de rodas', 'lojas de rodas', 'comercio de rodas', 'centro de rodas', 'rodas e pneus', 'pneus e rodas', 'rodas liga leve', 'roda liga leve', 'aros e rodas', 'rodas automotivas', 'roda automotiva', 'house of rodas', 'rodas tuning', 'rodas premium'],
    'lava-rápidos': ['lava rapido', 'lava jato', 'lavagem de carros', 'lava car', 'car wash', 'lavagem automotiva', 'lavagem de veiculos', 'lava auto', 'auto lava', 'ecolav', 'eco lav'],
    'concessionárias': ['concessionaria', 'concessionarias', 'concessionaria de veiculos', 'concessionaria autorizada', 'revenda autorizada', 'concessionaria fiat', 'concessionaria volkswagen', 'concessionaria chevrolet', 'concessionaria ford', 'concessionaria toyota', 'concessionaria honda', 'concessionaria hyundai', 'concessionaria renault', 'concessionaria nissan', 'concessionaria jeep', 'concessionaria peugeot', 'concessionaria citroen', 'concessionaria mitsubishi', 'concessionaria caoa', 'concessionaria bmw', 'concessionaria mercedes', 'concessionaria audi', 'veiculos novos', 'veiculos zero km', 'showroom de veiculos', 'revenda de veiculos novos', 'concessionaria de caminhoes', 'concessionaria de motos', 'concessionaria volvo', 'concessionaria scania', 'concessionaria iveco', 'concessionaria mercedes-benz'],
    'postos de combustível': ['posto de combustivel', 'posto de combustível', 'postos de combustivel', 'postos de combustível', 'posto de gasolina', 'postos de gasolina', 'auto posto', 'autoposto', 'auto-posto', 'posto shell', 'posto ipiranga', 'posto petrobras', 'posto br', 'posto ale', 'posto raizen', 'posto graal', 'posto de etanol', 'posto de alcool', 'posto de álcool', 'posto de diesel', 'posto de gnv', 'posto bandeirado', 'posto bandeira branca', 'posto rodoviario', 'posto rodoviário', 'posto urbano', 'rede de postos', 'posto 24 horas', 'posto 24h', 'posto e conveniencia', 'posto e conveniência', 'posto multi-bandeira', 'posto multibandeira', 'revenda de combustiveis', 'revenda de combustíveis', 'revendedor de combustiveis'],
    'guincho e reboque': ['guincho', 'guinchos', 'reboque', 'auto socorro', 'autosocorro', 'servico de guincho', 'guincho 24 horas', 'reboque de veiculos', 'reboque automotivo', 'guincho automotivo', 'guincho para carros', 'guincho para motos', 'guincho para caminhoes', 'guincho pesado', 'guincho leve', 'guincho plataforma', 'guincho asa delta', 'guinchos e reboques', 'reboque 24 horas', 'remocao de veiculos', 'transporte de veiculos', 'transportador de veiculos', 'cegonheiro', 'cegonha de veiculos', 'reboque expresso', 'guincho rodoviario', 'guincho urbano', 'socorro mecanico', 'socorro automotivo', 'guinchos auto', 'guincho expresso', 'guinchamento'],
    'lojas de moto': ['moto', 'motos', 'motocicleta', 'motocicletas', 'loja de motos', 'concessionaria de motos', 'revenda de motos', 'motos novas', 'motos usadas', 'motos seminovas', 'multimarcas de motos', 'comercio de motos', 'venda de motos', 'pecas e motos', 'showroom de motos', 'concessionaria honda motos', 'concessionaria yamaha', 'concessionaria suzuki', 'concessionaria kawasaki', 'concessionaria bmw motos', 'concessionaria harley', 'concessionaria triumph', 'concessionaria ducati', 'motos custom', 'scooter', 'motonetas', 'ciclomotores', 'motos esportivas', 'motos trail', 'lojas de motos', 'motos zero km', 'autorizada honda motos', 'consorcio de motos'],
    'lojas de carro': ['revenda de veiculos', 'revenda de carros', 'multimarcas', 'loja de carros', 'comercio de veiculos', 'comercio de automoveis', 'veiculos seminovos', 'veiculos usados', 'carros usados', 'carros seminovos', 'auto multimarcas', 'auto center veiculos', 'venda de automoveis', 'showroom de carros', 'concessionaria multimarcas', 'compra e venda de veiculos', 'venda de carros', 'consignacao de veiculos', 'feirao de veiculos', 'auto shopping', 'garage de carros', 'revendedora de veiculos', 'auto revenda', 'agencia de veiculos', 'agencia de automoveis', 'distribuidora de veiculos', 'multimarca veiculos', 'loja de veiculos', 'comercio de carros', 'auto comercio', 'revenda automotiva', 'veiculos premium'],

    // ===== AGROPECUÁRIA =====
    'agropecuária': ['agropecuaria', 'agropecuária', 'agropecuarias', 'produtos rurais', 'casa agropecuaria', 'casa agropecuária', 'insumos agricolas', 'insumos agrícolas', 'loja agropecuaria', 'loja agropecuária', 'agro', 'agro center', 'agronegocio', 'agronegócio', 'casa do produtor rural', 'casa do agricultor', 'agro veterinaria', 'agro veterinária', 'agro insumos', 'agroquimicos', 'agroquímicos', 'sementes e insumos', 'fertilizantes e defensivos', 'racao animal', 'ração animal', 'medicamentos veterinarios', 'medicamentos veterinários', 'agropet', 'rural shop', 'casa rural', 'comercio agricola', 'comércio agrícola', 'cooperativa agropecuaria', 'distribuidora agropecuaria'],
    'casas agropecuárias': ['agropecuaria', 'agropecuária', 'casa agropecuaria', 'casa agropecuária', 'casa agropecuarista', 'loja agropecuaria', 'loja agropecuária', 'comercio agropecuario', 'comércio agropecuário', 'agro casa', 'agroshop', 'agropet', 'agropecuaria e veterinaria', 'agropecuária e veterinária', 'agropecuaria comercio', 'produtos agropecuarios', 'produtos agropecuários', 'racao animal loja', 'ração animal loja', 'rural shop', 'mundo agro', 'casa do produtor rural', 'casa do agricultor', 'casa do pecuarista', 'agropecuaria do campo', 'agropecuaria rural', 'comercio rural', 'agro center', 'agrocenter', 'celeiro agropecuario', 'celeiro agropecuário', 'casa do fazendeiro', 'agropecuaria veterinaria', 'casa agroveterinaria'],
    'cooperativas agrícolas': ['cooperativa', 'cooperativa agricola', 'cooperativa rural', 'cooperativa de produtores', 'cooperativa agro', 'coop agricola', 'cooperativa de agricultores', 'coop rural', 'cooperativa rural produtores'],
    'revendas de insumos agrícolas': ['revenda de insumos', 'revenda de insumos agricolas', 'revenda de insumos agrícolas', 'insumos agricolas', 'insumos agrícolas', 'defensivos agricolas', 'defensivos agrícolas', 'agroquimicos', 'agroquímicos', 'revenda agroquimica', 'revenda agroquímica', 'revenda agro', 'casa de defensivos', 'comercio de defensivos', 'fertilizantes loja', 'revenda de fertilizantes', 'fertilizantes agricolas', 'fertilizantes agrícolas', 'sementes loja', 'revenda de sementes', 'corretivos agricolas', 'corretivos agrícolas', 'adubos loja', 'revenda de adubos', 'inoculantes', 'fungicidas', 'herbicidas', 'inseticidas agricolas', 'inseticidas agrícolas', 'nutricao vegetal', 'nutrição vegetal', 'agro insumos', 'casa do agro', 'distribuidora de insumos agricolas'],
    'revendas de máquinas agrícolas': ['maquinas agricolas', 'máquinas agrícolas', 'revenda de maquinas agricolas', 'revenda de máquinas agrícolas', 'tratores', 'concessionaria de tratores', 'concessionária de tratores', 'concessionaria john deere', 'concessionaria new holland', 'concessionaria massey ferguson', 'concessionaria valtra', 'concessionaria case ih', 'colheitadeira', 'colheitadeiras', 'pulverizador agricola', 'plantadeira', 'plantadeiras', 'semeadora', 'roçadeira agricola', 'enfardadora', 'ensiladeira', 'maquinas para agricultura', 'máquinas para agricultura', 'maquinario agricola', 'maquinário agrícola', 'equipamentos agricolas', 'equipamentos agrícolas', 'revenda agro maquinas', 'agro maquinas', 'pecas agricolas', 'peças agrícolas', 'peças para tratores', 'tratores usados', 'tratores novos'],
    'tratores e implementos agrícolas': ['tratores', 'implementos agricolas', 'implementos agrícolas', 'maquinas agricolas', 'máquinas agrícolas', 'concessionaria de tratores', 'concessionária de tratores', 'plantadeira', 'colheitadeira', 'pulverizador', 'pulverizador agricola', 'pulverizador agrícola', 'semeadora', 'enfardadora', 'roçadeira', 'roçadeiras', 'arado', 'grade aradora', 'grade niveladora', 'subsolador', 'distribuidor de calcario', 'distribuidor de calcário', 'plataforma de colheita', 'reboque agricola', 'reboque agrícola', 'carreta agricola', 'carreta agrícola', 'tatu marchesan', 'jacto pulverizador', 'pecas para implementos', 'peças para implementos', 'implementos para tratores', 'maquinas e implementos agricolas', 'máquinas e implementos agrícolas'],
    'irrigação': ['irrigacao', 'irrigação', 'sistema de irrigacao', 'sistema de irrigação', 'aspersao', 'aspersão', 'gotejamento', 'irrigacao por gotejamento', 'irrigação por gotejamento', 'pivo central', 'pivô central', 'irrigacao agricola', 'irrigação agrícola', 'projeto de irrigacao', 'projeto de irrigação', 'empresa de irrigacao', 'empresa de irrigação', 'irrigacao automatizada', 'irrigação automatizada', 'irrigacao residencial', 'irrigação residencial', 'irrigacao para jardim', 'irrigação para jardim', 'irrigacao paisagismo', 'irrigação paisagismo', 'tubos para irrigacao', 'tubos para irrigação', 'mangueira de irrigacao', 'mangueira de irrigação', 'aspersor', 'aspersores', 'microaspersao', 'microaspersão', 'gotejador', 'kit irrigacao', 'kit irrigação', 'sistema agricola de irrigacao'],
    'silos e armazéns': ['silo', 'silos', 'armazem', 'armazém', 'armazens', 'armazéns', 'armazenagem de graos', 'armazenagem de grãos', 'silo metalico', 'silo metálico', 'silo de cereais', 'silo agricola', 'silo agrícola', 'silo elevado', 'silo de armazenagem', 'silo graneleiro', 'silos graneleiros', 'graneleiro', 'unidade armazenadora', 'armazem geral', 'armazém geral', 'armazem agricola', 'armazém agrícola', 'armazem de graos', 'armazém de grãos', 'fabricante de silos', 'projeto de silos', 'silo para racao', 'silo para ração', 'silo industrial', 'beneficiamento de graos', 'beneficiamento de grãos', 'secador de graos', 'secador de grãos', 'maquinas para silos', 'estrutura armazenadora', 'silo metalico agricola'],
    'granjas': ['granja', 'granjas', 'avicola', 'avícola', 'avicultura', 'avicultor', 'criadouro de aves', 'criação de aves', 'criacao de aves', 'ovos', 'ovos caipiras', 'ovos vermelhos', 'ovos brancos', 'ovos de granja', 'granja de ovos', 'granja de frango', 'granja de galinha', 'granja de poedeiras', 'galinhas poedeiras', 'frangos de corte', 'granja de corte', 'incubatorio', 'incubatório', 'pintinhos', 'pintainhos', 'matrizeiro', 'avicola industrial', 'avícola industrial', 'producao avicola', 'produção avícola', 'granja avicola', 'granja avícola', 'criatorio de aves', 'criatório de aves', 'galinheiro comercial', 'casa do ovo', 'distribuidora de ovos', 'ovos atacado'],

    // ===== MODA E VESTUÁRIO =====
    'lojas de roupas': ['roupas', 'vestuario', 'vestuário', 'boutique', 'moda', 'confeccao', 'confecção', 'loja de roupas', 'loja de moda', 'magazine de moda', 'moda feminina', 'moda masculina', 'moda jovem', 'moda casual', 'moda festa', 'moda praia', 'moda fitness', 'moda evangelica', 'moda evangélica', 'roupas femininas', 'roupas masculinas', 'roupas casuais', 'roupas sociais', 'jeanswear', 'malharia', 'malhas', 'bazar de roupas', 'brecho', 'brechó', 'outlet de roupas', 'multimarcas', 'fast fashion', 'pronta entrega vestuario'],
    'lojas de moda infantil': ['infantil', 'loja de moda infantil', 'moda infantil', 'roupas infantis', 'loja de roupas infantis', 'enxoval de bebe', 'enxoval de bebê', 'loja para criancas', 'loja para crianças', 'baby shop', 'kids store', 'loja infantil', 'loja de bebe', 'loja de bebê', 'roupinhas infantis', 'loja de roupas para criancas', 'loja de roupas para crianças', 'loja de roupas para bebe', 'loja de roupas para bebê', 'loja de calcados infantis', 'loja de calçados infantis', 'loja de uniforme escolar', 'loja de moda teen', 'moda teen', 'loja de festa infantil', 'loja de presentes infantis', 'loja de moda infantil masculina', 'loja de moda infantil feminina', 'franquia de moda infantil', 'butique infantil', 'loja de roupinhas', 'loja de bebe e crianca', 'loja de bebê e criança', 'loja de produtos infantis', 'loja de roupas para recem-nascido', 'loja de roupas para recém-nascido', 'loja de pijamas infantis', 'loja de moda kids', 'loja de roupas para gestantes e bebes', 'baby store', 'loja kids', 'loja baby', 'mundo baby', 'mundo kids', 'baby center', 'kids center', 'loja de crianca', 'loja de criança', 'boutique infantil', 'boutique kids', 'moda kids', 'moda baby', 'fashion kids', 'fashion baby', 'infantil store', 'loja infantil fashion', 'roupas para criancas loja', 'roupas para crianças loja', 'vestimenta infantil loja', 'roupa de crianca loja'],
    'lojas de calçados': ['calcados', 'calçados', 'sapatos', 'tenis', 'tênis', 'sapataria', 'loja de calcados', 'loja de calçados', 'loja de sapatos', 'sapatilharia', 'sapatos femininos', 'sapatos masculinos', 'sapatos infantis', 'calcados infantis', 'calçados infantis', 'calcados femininos', 'calçados femininos', 'calcados masculinos', 'calçados masculinos', 'sapatenis', 'sapatênis', 'botas', 'sandalias', 'sandálias', 'chinelos', 'tenis esportivos', 'tênis esportivos', 'sapatos sociais', 'sapato de couro', 'outlet de calcados', 'magazine de calcados', 'rede de calcados'],
    'lojas de bolsas e acessórios': ['bolsas', 'acessorios', 'acessórios', 'malas', 'carteiras', 'loja de bolsas', 'loja de acessorios', 'loja de acessórios', 'bolsaria', 'bolsa feminina', 'bolsa masculina', 'mochila', 'mochilas', 'loja de mochilas', 'loja de malas', 'malas de viagem', 'cintos', 'loja de cintos', 'oculos e acessorios', 'óculos e acessórios', 'bijuterias', 'loja de bijuterias', 'semijoias', 'semijoia', 'loja de semijoias', 'acessorios femininos', 'acessórios femininos', 'acessorios masculinos', 'acessórios masculinos', 'pochete', 'mundo das bolsas', 'casa das bolsas', 'rei das bolsas', 'imperio das bolsas', 'império das bolsas', 'loja boutique de bolsas', 'fashion bolsas', 'bolsas e acessorios femininos'],
    'joalherias': ['joalheria', 'joias', 'jóias', 'relojoaria', 'bijuteria', 'ourivesaria', 'casa das joias', 'mundo das joias', 'rei das joias', 'império das joias', 'joalheria fina', 'joalheria premium', 'joias de ouro', 'joias de prata', 'joias finas', 'joias semijoias', 'semijoias', 'semi-joias', 'casa de semijoias', 'loja de semijoias', 'aliancas', 'alianças', 'casa das alianças', 'aliança de casamento', 'aliança de noivado', 'anéis', 'aneis', 'colares', 'pulseiras', 'brincos', 'pingentes', 'corrente de ouro', 'casa do ouro', 'ourives', 'joias premium', 'joias e relógios', 'joias e relogios', 'casa do relogio', 'casa do relógio'],
    'óticas': ['otica', 'ótica', 'oticas', 'óticas', 'oculos', 'óculos', 'oculos de grau', 'óculos de grau', 'oculos de sol', 'óculos de sol', 'optica', 'óptica', 'lentes de contato', 'armacao de oculos', 'armação de óculos', 'consultoria optometrica', 'consultoria optométrica', 'exame de vista', 'optometrista', 'optometria', 'oftalmologia comercial', 'oculos infantil', 'óculos infantil', 'oculos esportivo', 'óculos esportivo', 'oculos polarizado', 'óculos polarizado', 'oculos multifocal', 'óculos multifocal', 'lentes oftalmicas', 'lentes oftálmicas', 'lentes transitions', 'oticas e relojoarias', 'franquia de oticas', 'laboratorio otico', 'laboratório óptico', 'rede de oticas', 'rede de óticas', 'oculos de grife', 'óculos de grife'],
    'confecções': ['confeccao', 'confecção', 'confeccoes', 'confecções', 'fabrica de roupas', 'fábrica de roupas', 'vestuario', 'vestuário', 'industria de confeccao', 'indústria de confecção', 'malharia', 'malharias', 'fabrica de malhas', 'fábrica de malhas', 'fabrica de uniformes', 'fábrica de uniformes', 'confeccao de moda', 'facção de costura', 'faccao de costura', 'oficina de costura', 'atelie de costura', 'ateliê de costura', 'industria textil', 'indústria têxtil', 'confeccao de jeans', 'confeccao de plus size', 'confeccao infantil', 'confeccao feminina', 'confeccao masculina', 'confeccao moda praia', 'confeccao moda fitness', 'confeccao multimarcas', 'pronta entrega confeccao'],
    'lojas de tecidos': ['tecidos', 'loja de tecidos', 'comercio de tecidos', 'casa de tecidos', 'armarinho', 'armarinhos', 'malhas', 'tecidos e aviamentos', 'aviamentos', 'tecidos para confeccao', 'tecidos finos', 'tecidos sob medida', 'tecidos por metro', 'tecidos para cortina', 'tecidos para estofado', 'tecidos para decoracao', 'tecidos infantis', 'tecidos para festa', 'tecidos importados', 'tecidos nacionais', 'fabrica de tecidos', 'distribuidora de tecidos', 'feira de tecidos', 'tecidos atacado', 'tecidos varejo', 'tecidos e malharias', 'tecidos planos', 'tricolinas', 'aviamento e tecidos', 'rendas e tecidos', 'comercial de tecidos', 'tecidos para uniforme'],
    'lojas de tecidos para decoração': ['tecidos', 'tecidos para decoracao', 'tecidos para decoração', 'tecidos decorativos', 'casa de tecidos', 'loja de tecidos', 'mundo dos tecidos', 'rei dos tecidos', 'tecidos para estofado', 'tecidos para estofamento', 'tecidos para cortina', 'tecidos para cortinas', 'casa dos tecidos decorativos', 'tecidos sob medida', 'tecidos importados', 'tecidos por metro', 'tecidos por atacado', 'tecidos premium', 'tecidos finos', 'tecidos suedine', 'tecido jacquard', 'jacquard', 'tecido chenille', 'chenille', 'tecido veludo', 'veludo loja', 'tecidos para tapeçaria', 'tecidos tapecaria', 'tecido linho', 'tecido sintético', 'tecido sintetico', 'tecido blackout loja', 'tecido voil', 'voil tecido', 'tecidos para sofá', 'tecidos para sofa', 'tecidos para almofada'],
    'ateliês de costura': ['atelie de costura', 'ateliê de costura', 'ateliês de costura', 'atelies de costura', 'costureira', 'costureiro', 'modista', 'modistas', 'oficina de costura', 'atelie de moda', 'ateliê de moda', 'atelie de alta costura', 'ateliê de alta costura', 'atelie sob medida', 'ateliê sob medida', 'costura sob medida', 'reformas em roupas', 'reforma de roupas', 'conserto de roupas', 'ajuste de roupas', 'atelie de noivas', 'ateliê de noivas', 'vestido de noiva sob medida', 'atelie de festa', 'ateliê de festa', 'atelie de costura masculina', 'atelie de costura feminina', 'atelier de costura', 'atelier moda', 'casa de costura', 'estudio de costura', 'estúdio de costura', 'atelie costura artesanal', 'oficina de moda', 'profissional de costura', 'studio de moda atelie'],
    'fábricas de uniformes': ['fabrica de uniformes', 'fábrica de uniformes', 'confeccao de uniformes', 'confecção de uniformes', 'uniformes', 'uniformes profissionais', 'uniformes industriais', 'uniformes corporativos', 'uniformes empresariais', 'uniformes sociais', 'uniformes escolares', 'uniformes hospitalares', 'uniformes esportivos', 'uniformes para empresas', 'fabricante de uniformes', 'industria de uniformes', 'indústria de uniformes', 'workwear', 'epi vestuario', 'roupa profissional', 'jaleco profissional', 'macacao industrial', 'macacão industrial', 'avental profissional', 'camisaria corporativa', 'camisetas personalizadas uniformes', 'uniformes em malha', 'confeccao para empresas'],
    'malharias': ['malharia', 'malharias', 'malhas', 'tricot', 'tricô', 'malharia industrial', 'malharia retilinea', 'malharia retilínea', 'malharia circular', 'malharia familiar', 'fabrica de malhas', 'fábrica de malhas', 'industria de malhas', 'indústria de malhas', 'confeccao em malha', 'confecção em malha', 'malhas femininas', 'malhas masculinas', 'malhas infantis', 'malha esportiva', 'malha pv', 'malha cotton', 'malha viscose', 'malha algodao', 'malha algodão', 'malha helanca', 'malha piquet', 'malha ribana', 'malharia atacado', 'malharia varejo', 'malharia familiar pequena', 'malharia exportacao', 'malharia exportação', 'beneficiamento de malhas', 'fios para malharia', 'malha estampada', 'malharia personalizada', 'malharia profissional'],
    'bordados': ['bordado', 'bordados', 'bordadeira', 'bordadeiras', 'atelie de bordados', 'ateliê de bordados', 'bordado computadorizado', 'bordado a mao', 'bordado à mão', 'bordado eletronico', 'bordado eletrônico', 'bordado digital', 'bordados industriais', 'bordados personalizados', 'bordado em camisa', 'bordado em uniforme', 'bordado em jaleco', 'bordado em bone', 'bordado em boné', 'bordado em camiseta', 'bordado em toalha', 'bordado de logo', 'bordado de logomarca', 'bordado para empresa', 'bordado corporativo', 'bordado profissional', 'bordado artesanal', 'estamparia e bordado', 'estamparia e bordados', 'bordado fino', 'bordado richelieu', 'bordado ponto cruz', 'bordado a maquina', 'bordado à máquina', 'casa de bordados', 'oficina de bordados'],

    // ===== CASA E DECORAÇÃO =====
    'móveis': ['moveis', 'móveis', 'moveis planejados', 'móveis planejados', 'marcenaria', 'loja de moveis', 'loja de móveis', 'casa dos móveis', 'mundo dos móveis', 'rei dos móveis', 'império dos móveis', 'móveis sob medida', 'moveis sob medida', 'móveis residenciais', 'móveis comerciais', 'móveis para escritório', 'moveis para escritorio', 'móveis para cozinha', 'moveis para cozinha', 'móveis para sala', 'móveis para quarto', 'móveis modulados', 'casa de móveis planejados', 'móveis premium', 'móveis populares', 'móveis usados', 'móveis e decoração', 'móveis rústicos', 'móveis rusticos', 'móveis de madeira', 'casa do móvel', 'fábrica de móveis', 'fabrica de moveis', 'móveis por encomenda', 'móveis modernos', 'móveis design'],
    'lojas de cama, mesa e banho': [
      'cama mesa banho', 'cama mesa e banho', 'cama e mesa', 'mesa e banho', 'cama banho',
      'cama, mesa e banho', 'cama mesa, banho', 'banho cama mesa',
      'enxoval', 'enxovais', 'enxoval para noivas', 'enxoval de noiva', 'enxoval de bebe',
      'enxoval infantil', 'enxoval para casa', 'enxoval do lar', 'loja de enxovais',
      'toalhas', 'toalha', 'toalha de banho', 'toalhas de banho', 'toalhas de mesa',
      'toalha de mesa', 'toalha de rosto', 'toalhas de rosto',
      'lencois', 'lencol', 'lençol', 'lençóis',
      'jogo de cama', 'jogos de cama', 'jogo de toalha', 'jogos de toalha', 'jogo americano',
      'jogos americanos', 'jogo de banho', 'kit cama',
      'roupa de cama', 'roupas de cama', 'roupa de banho', 'roupa de mesa', 'roupas de mesa',
      'roupa para cama', 'roupas para cama mesa e banho',
      'colcha', 'colchas', 'cobre leito', 'cobre-leito',
      'edredom', 'edredons', 'edredon',
      'protetor de colchao', 'protetores de colchao', 'capa de colchao',
      'fronha', 'fronhas',
      'travesseiro', 'travesseiros',
      'almofada', 'almofadas', 'capa de almofada', 'capas de almofada',
      'cortina', 'cortinas', 'persiana', 'persianas',
      'tapete', 'tapetes', 'passadeira', 'passadeiras',
      'manta', 'mantas', 'cobertor', 'cobertores', 'mantas e cobertores',
      'colchao', 'colchoes', 'colchoes e enxovais',
      'artigos para o lar', 'artigos do lar', 'artigos para casa', 'artigos para o lar e decoracao',
      'casa e decoracao', 'casa decoracao', 'lar e decoracao', 'tudo para casa', 'tudo para o lar',
      'cama mesa banho e decoracao', 'roupas de cama mesa e banho',
      'loja de cama', 'loja de cama mesa e banho', 'comercio de enxovais',
      'cama mesa banho cortinas', 'enxoval e decoracao',
      'magazine', 'magazines', 'loja de departamento', 'lojas de departamento', 'loja de departamentos', 'utilidades para o lar',
      'fabrica de toalhas', 'fabrica de enxovais', 'fabrica de roupa de cama',
      'distribuidora de enxovais', 'atacado de enxovais', 'atacado de toalhas',
      'confeccao de enxovais', 'confeccao de toalhas', 'confeccao de roupa de cama',
      // Redes/marcas conhecidas do segmento
      'daju', 'mmartan', 'm martan', 'altenburg', 'buettner', 'teka', 'artex', 'karsten',
      'santista', 'lepper', 'camesa', 'camessa', 'casa moysés', 'casa moyses',
      'la casa', 'westwing', 'tok stok', 'tok&stok', 'etna', 'camicado',
    ],
    'lojas de utilidades domésticas': ['utilidades domesticas', 'utilidades domésticas', 'artigos para casa', 'utensilios domesticos', 'utensílios domésticos', 'loja de utilidades', 'casa e cozinha', 'cama mesa e banho', 'cama mesa banho', 'artigos para o lar', 'casa & decoração', 'casa e decoracao', 'organizadores domesticos', 'utensilios de cozinha', 'utensílios de cozinha', 'panelaria', 'panelas e utensilios', 'utilidades para o lar', 'enxoval', 'enxoval para casa', 'magazine de utilidades', 'rede de utilidades', 'mundo do lar', 'casa pratica', 'casa prática', 'utilidades em geral', 'lar e cozinha', 'casa fácil', 'casa facil', 'utilidades importadas'],
    'lojas de utilidades': ['utilidades', 'bazar', 'variedades', 'presentes', 'loja de utilidades', 'loja de variedades', 'loja de presentes', 'magazine de variedades', 'bazar e presentes', 'utilidades em geral', 'loja de R$ 1,99', 'loja de tudo por', 'loja de produtos importados', 'loja popular', 'loja de R$ 5', 'loja de R$ 10', 'casa do bazar', 'mundo das variedades', 'achadinhos', 'utilidades para o lar', 'organizadores e utilidades', 'lembrancinhas', 'artigos para festa', 'papelaria e variedades', 'mil utilidades', 'casa de presentes', 'utilidades baratas'],
    'bazares': ['bazar', 'bazares', 'casa do bazar', 'mundo do bazar', 'rei do bazar', 'imperio do bazar', 'império do bazar', 'bazar e presentes', 'bazar e variedades', 'bazar e utilidades', 'bazar e papelaria', 'bazar popular', 'bazar chines', 'bazar chinês', 'bazar oriental', 'bazar da familia', 'bazar da família', 'bazar do lar', 'bazar da esquina', 'bazar central', 'bazar do bairro', 'bazar 1,99', 'bazar 1.99', 'bazar tudo por', 'bazar barato', 'bazar mil coisas', 'bazar mil itens', 'bazar achadinhos', 'bazar variedades', 'bazar utilidades', 'bazar de presentes', 'bazar comercial', 'bazar loja', 'lojas bazar'],

    'lojas de decoração': ['loja de decoracao', 'lojas de decoracao', 'artigos decorativos', 'casa e decoracao', 'objetos de decoracao', 'decoracao para casa', 'decoracao residencial', 'decoracao de ambientes', 'comercio de decoracao', 'utilidades e decoracao', 'cama mesa banho e decoracao', 'presentes e decoracao', 'decoracoes em geral', 'enxoval e decoracao', 'iluminacao e decoracao', 'decoracao de festas', 'decoracao para eventos', 'decoracoes natalinas', 'decoracao tematica', 'arranjos decorativos', 'vasos decorativos', 'quadros decorativos', 'esculturas decorativas', 'almofadas decorativas', 'tapetes decorativos', 'cortinas decorativas', 'plantas decorativas', 'decor', 'casa decor', 'home decor', 'ambientes decorados', 'decoracao moderna'],
    'design de interiores': ['design de interiores', 'decoracao de interiores', 'designer de interiores', 'projeto de interiores', 'consultoria de interiores', 'design e decoracao', 'arquitetura de interiores', 'interior design', 'projetos residenciais', 'projetos comerciais', 'ambientacao', 'designer ambientes', 'home staging', 'projetos de decoracao', 'estudio de interiores', 'escritorio de design de interiores', 'reforma e decoracao', 'consultora de decoracao', 'estilista de ambientes', 'planejamento de interiores', 'design comercial', 'design residencial', 'projetos de moveis', 'projetos personalizados', 'projetos sob medida', 'design de ambientes', 'decoradores', 'designers ambientes', 'projetistas de interiores', 'consultoria em decoracao', 'arquitetura e interiores', 'studio de design'],
    'lojas de tapeçaria, cortinas e persianas': ['tapecaria', 'tapeçaria', 'cortinas', 'persianas', 'blackout', 'casa das cortinas', 'casa de cortinas', 'casa de persianas', 'mundo das cortinas', 'rei das cortinas', 'cortinas e persianas', 'persianas e cortinas', 'cortineiro', 'persianas verticais', 'persianas horizontais', 'persianas romanas', 'persianas rolo', 'persiana rolô', 'persiana romana', 'persiana double vision', 'persiana sob medida', 'cortina sob medida', 'cortina blackout', 'cortina de tecido', 'cortinas decorativas', 'cortinas premium', 'tapeçaria sob medida', 'tapeçaria automotiva loja', 'tapeçaria de móveis', 'estofado sob medida', 'reforma de estofados', 'cortinaria', 'casa do persiana', 'persianas e cortinas loja'],
    'lojas de colchões': ['colchoes', 'colchao', 'cama e colchao', 'loja de colchoes', 'colchoaria', 'colchoarias', 'comercio de colchoes', 'fabrica de colchoes', 'distribuidora de colchoes', 'colchoes ortopedicos', 'colchoes mola', 'colchoes espuma', 'colchoes box', 'colchoes magneticos', 'colchoes de mola ensacada', 'colchoes king', 'colchoes queen', 'colchoes casal', 'colchoes solteiro', 'cama box', 'box e colchao', 'colchoes ortobom', 'colchoes castor', 'colchoes herval', 'colchoes plumatex', 'cama travesseiro e colchao', 'travesseiros e colchoes', 'mundo do colchao', 'rei do colchao', 'casa do colchao', 'shopping do colchao', 'sono e colchao'],
    'revendedores de colchões': ['revenda de colchoes', 'revenda de colchões', 'colchao', 'colchão', 'colchoes', 'colchões', 'loja de colchões', 'loja de colchoes', 'casa do colchão', 'casa dos colchões', 'mundo do colchão', 'rei do colchão', 'império do colchão', 'colchões castor', 'colchões ortobom', 'colchões premium', 'colchão de molas', 'colchão de espuma', 'colchão de látex', 'colchão de latex', 'colchão king', 'colchão queen', 'colchão casal', 'colchão solteiro', 'cama box', 'box e colchão', 'cama e colchão', 'cama box loja', 'travesseiros', 'travesseiro', 'colchão ortopedico', 'colchão ortopédico', 'colchão massageador', 'colchão premium importado', 'cama auxiliar', 'colchonete', 'casa do sono'],
    'colchoarias': ['colchoaria', 'colchoes', 'colchões', 'cama e colchao', 'cama e colchão', 'casa do colchão', 'mundo do colchão', 'rei do colchão', 'império do colchão', 'colchoaria premium', 'colchão king', 'colchão queen', 'colchão casal', 'colchão solteiro', 'colchão de molas', 'colchão de espuma', 'colchão de látex', 'colchão ortopédico', 'colchão massageador', 'cama box loja', 'box e colchão', 'travesseiros e colchões', 'travesseiros', 'cama auxiliar', 'colchonete', 'colchões castor', 'colchões ortobom', 'colchoaria delivery', 'colchoaria popular', 'colchoaria premium importada', 'casa do sono', 'casa da cama', 'casa box e colchão', 'colchão sob medida', 'roupa de cama colchoaria'],
    'distribuidores de colchões': ['distribuidora de colchoes', 'colchoes atacado', 'colchoes para revenda', 'atacadista de colchoes', 'colchoes atacadista', 'distribuidora de colchões', 'distribuidor de colchoes', 'distribuidores de colchoes', 'distribuidoras de colchoes'],
    'lojas de colchões terapêuticos': ['colchoes', 'colchao terapeutico', 'colchao ortopedico', 'colchao magnetico', 'colchao magnetico loja', 'colchao ortopedico loja', 'colchoes terapeuticos', 'colchão terapêutico loja', 'colchoes ortopedicos loja', 'cama terapeutica loja', 'colchao saude loja'],
    'lojas de artigos para piscina': ['artigos para piscina', 'artigos para piscinas', 'piscina', 'piscinas', 'piscinaria', 'tratamento de agua', 'tratamento de piscina', 'produtos para piscina', 'produtos quimicos para piscina', 'aquecedor de piscina', 'capa de piscina', 'manutencao de piscinas', 'limpeza de piscinas', 'piscineiro', 'mundo da piscina', 'casa da piscina', 'cloro'],
    'lojas de eletrodomésticos': ['eletrodomesticos', 'loja de eletrodomesticos', 'eletro', 'magazine', 'lojas eletro', 'eletroeletronicos', 'eletro moveis', 'moveis e eletrodomesticos', 'comercio de eletrodomesticos', 'eletro casa', 'eletro lar', 'casa e eletro', 'lojas casas bahia', 'magazine luiza', 'lojas americanas', 'ponto frio', 'fast shop', 'eletrodomesticos linha branca', 'eletroportateis', 'linha branca', 'geladeiras', 'fogoes', 'maquinas de lavar', 'micro-ondas', 'lava louças', 'aspirador de po', 'ar condicionado loja', 'climatizadores loja', 'tv e som', 'audio e video', 'eletrodomesticos novos', 'eletrodomesticos usados', 'rei dos eletro'],

    // ===== JARDINAGEM E FLORICULTURA =====
    'floriculturas': ['floricultura', 'floriculturas', 'flores', 'garden center', 'plantas', 'arranjos florais', 'flora', 'casa de flores', 'loja de flores', 'flores e plantas', 'plantas ornamentais', 'jardinagem', 'jardim e plantas', 'paisagismo', 'flores naturais', 'flores artificiais', 'buques de flores', 'buquês de flores', 'coroa de flores', 'coroas funebres', 'coroas fúnebres', 'arranjos para casamento', 'arranjos para festa', 'cesta de flores', 'cestas de flores', 'flores delivery', 'flores online', 'florista', 'arte floral', 'paisagismo e jardinagem', 'mundo das flores'],
    'garden center': ['garden center', 'jardinagem', 'plantas', 'floricultura', 'casa de plantas', 'mundo das plantas', 'rei das plantas', 'império das plantas', 'casa do jardim', 'mundo do jardim', 'rei do jardim', 'centro de jardinagem', 'jardim e paisagismo', 'paisagismo loja', 'plantas ornamentais', 'mudas e plantas', 'mudas', 'sementes e mudas', 'vasos e plantas', 'vasos decorativos jardim', 'fertilizantes para jardim', 'adubo para plantas', 'substrato', 'terra vegetal', 'plantas tropicais', 'plantas suculentas', 'suculentas e cactos', 'cactos e suculentas', 'orquideas loja', 'orquídeas loja', 'casa das orquídeas', 'palmeiras loja', 'plantas para jardim', 'plantas para apartamento', 'plantas indoor', 'casa do paisagista', 'centro de plantas'],
    'garden centers': ['garden center', 'garden centers', 'jardinagem', 'plantas', 'floricultura', 'casa de plantas', 'mundo das plantas', 'rei das plantas', 'império das plantas', 'casa do jardim', 'mundo do jardim', 'centro de jardinagem', 'jardim e paisagismo', 'paisagismo loja', 'plantas ornamentais', 'mudas e plantas', 'mudas', 'sementes e mudas', 'vasos e plantas', 'vasos decorativos jardim', 'fertilizantes para jardim', 'adubo para plantas', 'substrato', 'terra vegetal', 'plantas tropicais', 'suculentas e cactos', 'orquideas loja', 'orquídeas loja', 'casa das orquídeas', 'palmeiras loja', 'plantas para jardim', 'plantas para apartamento', 'plantas indoor', 'casa do paisagista', 'centro de plantas', 'plantas premium'],
    'paisagismo e jardinagem': ['paisagismo', 'jardinagem', 'paisagista', 'jardineiro', 'empresa de paisagismo', 'empresa de jardinagem', 'projeto de paisagismo', 'projeto de jardim', 'manutencao de jardim', 'manutencao de jardins', 'criacao de jardins', 'jardim vertical', 'jardim suspenso', 'paisagismo residencial', 'paisagismo comercial', 'paisagismo corporativo', 'paisagismo urbano', 'arquitetura paisagistica', 'jardinagem profissional', 'servico de jardinagem', 'jardinagem residencial', 'jardinagem comercial', 'poda de arvores', 'plantio de gramado', 'gramado esmeralda', 'paisagismo e plantas', 'design de jardins', 'consultoria em paisagismo', 'paisagismo sustentavel', 'irrigacao de jardim', 'cascatas e fontes', 'lago ornamental'],
    'empresas de paisagismo e jardinagem': ['paisagismo', 'jardinagem', 'manutencao de jardim', 'manutenção de jardim', 'paisagista', 'paisagistas', 'empresa de paisagismo', 'empresa de jardinagem', 'projeto de paisagismo', 'projeto paisagístico', 'projeto paisagistico', 'execução de paisagismo', 'execucao de paisagismo', 'manutenção de jardins', 'manutencao de jardins', 'manutenção predial paisagismo', 'jardim vertical', 'jardins verticais', 'jardim suspenso', 'corte de grama empresa', 'roçada empresa', 'rocada empresa', 'plantio de árvores', 'plantio de arvores', 'paisagismo residencial', 'paisagismo comercial', 'paisagismo corporativo', 'paisagismo de condomínios', 'paisagismo de condominios', 'paisagismo de praças', 'paisagismo de pracas', 'topiaria', 'topiarista', 'jardinagem profissional', 'manutenção de áreas verdes', 'manutencao de areas verdes', 'paisagismo premium', 'paisagismo sustentável', 'paisagismo sustentavel', 'jardinagem ecológica'],
    'viveiros de plantas': ['viveiro de plantas', 'viveiros de plantas', 'mudas', 'viveiro de mudas', 'producao de mudas', 'comercio de mudas', 'mudas frutiferas', 'mudas ornamentais', 'mudas nativas', 'mudas de eucalipto', 'mudas de cafe', 'horto florestal', 'horto', 'hortos', 'floricultura e mudas', 'casa de plantas', 'mundo das plantas', 'reino das plantas', 'jardim das plantas', 'plantas ornamentais', 'plantas para jardim', 'plantas em geral', 'palmeiras e mudas', 'mudas de arvores', 'flora ornamental', 'comercio de plantas', 'distribuidora de plantas', 'mudas e plantas', 'mudas selecionadas', 'viveirista', 'mudas certificadas', 'mudas de citrus'],

    // ===== CARNES E AÇOUGUES =====
    'açougues': ['acougue', 'açougue', 'acougues', 'açougues', 'casa de carnes', 'casas de carnes', 'casa de carne', 'carnes e frios', 'frios e carnes', 'boutique de carnes', 'frigorifico', 'frigorífico', 'mini frigorifico', 'mini frigorífico', 'comercio de carnes', 'comércio de carnes', 'venda de carnes', 'casa do acougueiro', 'casa do açougueiro', 'açougue de bairro', 'acougue de bairro', 'açougue tradicional', 'acougue tradicional', 'açougue premium', 'acougue premium', 'açougue gourmet', 'acougue gourmet', 'casa de carnes premium', 'açougue boutique', 'mercado de carnes', 'casa do churrasco acougue', 'casa do churrasco açougue', 'cortes especiais', 'cortes nobres', 'carnes maturadas acougue', 'carnes maturadas açougue', 'rotisseria e açougue', 'açougue e mercearia', 'acougue e mercearia', 'casa de aves e carnes', 'açougue 24 horas', 'açougue express'],
    'açouguerias': ['acougueria', 'açougueria', 'acouguerias', 'açouguerias', 'acougue', 'açougue', 'casa de carnes', 'casas de carnes', 'frios e embutidos', 'comercio de carnes', 'comércio de carnes', 'venda de carnes', 'açougue tradicional', 'acougue tradicional', 'açougue de bairro', 'acougue de bairro', 'açougue boutique', 'casa de carnes premium', 'açougue premium', 'acougue premium', 'açougue gourmet', 'acougue gourmet', 'casa do acougueiro', 'casa do açougueiro', 'cortes especiais', 'cortes nobres', 'mercado de carnes', 'casa de aves e carnes', 'mini frigorifico', 'mini frigorífico', 'rotisseria e acougueria', 'rotisseria e açougueria', 'casa de carnes selecionadas', 'comercio de cortes especiais', 'comércio de cortes especiais', 'casa do churrasco', 'casa do churrasco acougueria', 'casa de carnes resfriadas', 'açougue executivo'],
    'casas de carnes': ['casa de carnes', 'casas de carnes', 'acougue', 'acougues', 'boutique de carnes', 'boutique de carne', 'comercio de carnes', 'carnes nobres', 'carnes especiais', 'casa do churrasco', 'casa de carne nobre', 'frigorifico boutique', 'casa de carnes especiais', 'casa de carnes premium', 'depósito de carnes', 'distribuidora de carnes', 'mercearia de carnes', 'carnes selecionadas', 'angus boutique', 'wagyu boutique', 'carnes resfriadas', 'carnes maturadas', 'carne de qualidade', 'comercio de carnes bovinas', 'casas de carne suina', 'casa de aves', 'rotisseria de carnes', 'casa de carne e linguica', 'churrascaria boutique', 'boutique gourmet de carnes', 'açougue gourmet', 'açougue boutique'],
    'açougues gourmet': ['acougue', 'açougue', 'acougue gourmet', 'boutique de carnes', 'carnes nobres', 'carnes premium', 'casa de carnes premium', 'boutique de carnes gourmet', 'acougue premium', 'açougue premium', 'carnes especiais', 'casa de cortes nobres', 'acougue de carnes nobres', 'casa de carnes gourmet', 'boutique carnes especiais'],
    'casas de frangos': ['casa de frangos', 'casas de frangos', 'casa do frango', 'frango assado', 'frango grelhado', 'frangos assados', 'rotisseria de frango', 'rotisseria', 'rotisserie de frango', 'rotisserie', 'rei do frango', 'frango express', 'frango premium', 'frango caipira', 'frango do produtor', 'casa do frango caipira', 'frangos especiais', 'frango temperado', 'casa do galeto', 'galeto', 'galetos', 'frango churrasco', 'churrasqueira de frangos', 'mundo do frango', 'frangueria', 'distribuidora de frangos', 'casa do frango assado', 'frango espetinho', 'frango no rolete', 'casa do frango especial', 'frango delivery', 'casa de frangos congelados'],
    'peixarias': ['peixaria', 'peixarias', 'pescado', 'pescados', 'frutos do mar', 'comercio de pescados', 'casa do peixe', 'casa de peixes', 'mercado de peixes', 'mercado do peixe', 'pescaria comercio', 'distribuidora de pescados', 'distribuidora de peixes', 'entreposto de pescados', 'comercio de frutos do mar', 'mariscos e peixes', 'peixaria gourmet', 'peixaria boutique', 'depósito de pescados', 'venda de peixes', 'pescado fresco', 'pescados congelados', 'salmao e atum', 'pescados nobres', 'casa do pescador', 'pescados em geral', 'venda de camarao', 'casa do camarao', 'mariscaria', 'peixaria do mercado', 'pescados naturais', 'pescados artesanais'],

    // ===== LATICÍNIOS E QUEIJOS =====
    'laticínios': ['laticinios', 'laticínios', 'laticinio', 'laticínio', 'industria de laticinios', 'indústria de laticínios', 'fabrica de laticinios', 'fábrica de laticínios', 'industria laticinios', 'leite', 'leite pasteurizado', 'leite uht', 'leite condensado fabrica', 'leite condensado fábrica', 'leite em po fabrica', 'leite em pó fábrica', 'queijo', 'queijos', 'fabrica de queijos', 'fábrica de queijos', 'producao de queijos laticinio', 'queijaria laticinio', 'iogurte', 'iogurtes', 'fabrica de iogurte', 'fábrica de iogurte', 'manteiga producao', 'manteiga produção', 'requeijao laticinio', 'requeijão laticínio', 'creme de leite fabrica', 'creme de leite fábrica', 'doce de leite producao', 'doce de leite produção', 'cooperativa de laticinios', 'cooperativa de laticínios', 'usina de beneficiamento de leite', 'beneficiamento de leite', 'industria leiteira', 'indústria leiteira', 'central de laticinios', 'central de laticínios', 'mini usina de leite', 'fabrica de derivados do leite', 'fábrica de derivados do leite', 'derivados lacteos', 'derivados lácteos'],
    'queijarias': ['queijaria', 'queijarias', 'queijos', 'queijo artesanal', 'queijos artesanais', 'casa do queijo', 'casa de queijos', 'mundo do queijo', 'rota do queijo', 'queijo da serra', 'queijo canastra', 'queijo minas', 'queijo serrano', 'queijo colonial', 'queijos coloniais', 'queijo provolone', 'queijo mussarela artesanal', 'queijo prato artesanal', 'queijo parmesao', 'queijo parmesão', 'queijo gorgonzola', 'queijo gouda artesanal', 'queijo brie', 'queijos finos', 'queijos especiais', 'queijos premium', 'fromagerie', 'fromageria', 'queijaria artesanal', 'queijaria gourmet', 'queijaria boutique', 'producao de queijos', 'produção de queijos', 'fabrica de queijos', 'fábrica de queijos', 'laticinio queijaria'],
    'empórios de queijos': ['emporio de queijo', 'empório de queijo', 'emporio de queijos', 'empório de queijos', 'emporio', 'queijaria', 'queijarias', 'queijos artesanais', 'casa de queijos', 'queijo', 'laticinios', 'laticínios', 'laticinio', 'queijos', 'queijos finos', 'queijos especiais', 'queijos importados', 'queijos coloniais', 'queijo minas', 'queijo da serra', 'queijo canastra', 'casa do queijo', 'mundo do queijo', 'rota do queijo', 'frios e queijos', 'embutidos e queijos', 'tabua de frios', 'tábua de frios', 'queijos e vinhos', 'fromagerie', 'queijaria artesanal'],

    // ===== EMPÓRIOS E DELICATESSENS =====
    'delicatessens': ['delicatessen', 'delicatessens', 'deli', 'delis', 'casa deli', 'mundo deli', 'emporio', 'empório', 'emporios', 'empórios', 'emporio gourmet', 'empório gourmet', 'mercearia gourmet', 'frios importados', 'frios e queijos importados', 'frios e queijos finos', 'casa de frios e queijos', 'casa de frios finos', 'casa de antepastos', 'antepastos importados', 'gourmet store', 'gourmet shop', 'casa gourmet', 'mundo gourmet', 'casa do gourmet', 'casa de azeites e vinagres', 'casa de queijos e vinhos', 'queijos e vinhos delicatessen', 'tabua de frios', 'tábua de frios', 'embutidos importados', 'embutidos artesanais', 'embutidos finos', 'casa de embutidos', 'casa de massas frescas deli', 'casa de defumados', 'defumados artesanais', 'casa do bacalhau', 'casa de bacalhau', 'comercio gourmet', 'comércio gourmet', 'imports gourmet', 'casa internacional gourmet', 'rotisserie gourmet deli'],
    'empórios': ['emporio', 'empório', 'emporios', 'empórios', 'casa emporio', 'casa empório', 'mundo emporio', 'mundo empório', 'rei do emporio', 'rei do empório', 'emporio de bairro', 'empório de bairro', 'emporio gourmet', 'empório gourmet', 'mercearia gourmet', 'mercearia fina', 'mercearia premium', 'delicatessen', 'casa de produtos finos', 'casa de produtos importados', 'frios e queijos emporio', 'frios e queijos empório', 'casa de azeites', 'casa de vinhos', 'queijos e vinhos emporio', 'queijos e vinhos empório', 'casa de antepastos emporio', 'antepastos importados', 'casa de embutidos', 'embutidos artesanais', 'comercio gourmet', 'comércio gourmet', 'tabua de frios emporio', 'tábua de frios empório', 'casa de massas frescas emporio', 'gourmet store', 'gourmet shop', 'emporio organico', 'empório orgânico', 'emporio natural', 'empório natural', 'emporio cafe', 'empório café', 'emporio especiarias', 'empório especiarias', 'imports emporio'],
    'empórios gourmet': ['emporio gourmet', 'empório gourmet', 'mercearia gourmet', 'delicatessen', 'casa gourmet', 'emporio', 'empório', 'mercearia fina', 'casa de produtos finos', 'loja gourmet', 'mundo gourmet', 'rei do gourmet', 'império gourmet', 'mercado gourmet', 'mercado fino', 'casa de delicatessen', 'casa de iguarias', 'iguarias', 'produtos importados loja', 'casa de importados', 'mercearia importados', 'empório de queijos', 'empório de vinhos', 'empório premium', 'emporium', 'fine food', 'gourmet shop', 'gourmet store', 'casa do queijo gourmet', 'casa do azeite gourmet', 'mercearia premium', 'casa de produtos selecionados', 'empório saudável', 'empório artesanal', 'empório regional gourmet', 'casa boutique gourmet'],
    'empórios naturais': ['emporio natural', 'empório natural', 'emporios naturais', 'empórios naturais', 'produtos naturais', 'organicos', 'orgânicos', 'loja de produtos naturais', 'casa de produtos naturais', 'casa naturalista', 'mundo natural', 'natural shop', 'emporio organico', 'empório orgânico', 'alimentos naturais', 'alimentos saudaveis', 'alimentos saudáveis', 'sem gluten', 'sem glúten', 'sem lactose', 'vegano', 'vegana', 'vegetariano', 'integral', 'integrais', 'graos e cereais', 'grãos e cereais', 'suplementos naturais', 'fitoterapicos', 'fitoterápicos', 'cha e ervas', 'chá e ervas', 'casa do natural'],

    // ===== BEBIDAS =====
    'lojas de bebidas': ['loja de bebidas', 'lojas de bebidas', 'casa de bebidas', 'comercio de bebidas', 'comércio de bebidas', 'adega', 'adegas', 'distribuidora de bebidas', 'distribuidor de bebidas', 'deposito de bebidas', 'depósito de bebidas', 'depósitos de bebidas', 'depositos de bebidas', 'mundo das bebidas', 'rei das bebidas', 'imperio das bebidas', 'império das bebidas', 'casa do whisky', 'casa do gin', 'casa da cerveja loja', 'cervejas especiais loja', 'casa do destilado', 'destilados loja', 'cachacaria loja', 'cachaçaria loja', 'enoteca', 'wine shop', 'wine store', 'casa de vinhos loja', 'lojas de vinhos', 'loja de vinhos premium', 'loja conveniencia bebidas', 'loja conveniência bebidas', 'casa de bebidas premium', 'loja de bebidas importadas', 'loja de bebidas geladas', 'beer shop', 'beer store', 'casa do drink', 'mundo do drink', 'wine bar loja', 'cervejaria loja', 'choperia loja'],
    'lojas de vinhos': ['loja de vinhos', 'lojas de vinhos', 'wine', 'wine shop', 'wine store', 'wine bar', 'wine club', 'casa de vinhos', 'casa do vinho', 'mundo do vinho', 'rei do vinho', 'imperio do vinho', 'império do vinho', 'adega', 'adegas', 'enoteca', 'enotecas', 'distribuidora de vinhos', 'distribuidor de vinhos', 'importadora de vinhos', 'comercio de vinhos', 'comércio de vinhos', 'vinhos finos', 'vinhos importados', 'vinhos premium', 'vinhos selecionados', 'vinhos chilenos loja', 'vinhos argentinos loja', 'vinhos italianos loja', 'vinhos franceses loja', 'vinhos portugueses loja', 'vinhos brasileiros loja', 'espumantes loja', 'champagne loja', 'wine club brasil', 'casa do espumante', 'rota do vinho loja', 'vinho gourmet', 'sommelier loja', 'wine market', 'casa do vinho fino', 'casa do colecionador wine', 'vinhos por assinatura'],
    'cervejarias': ['cervejaria', 'cervejarias', 'cerveja artesanal', 'brewpub', 'cervejaria artesanal', 'micro cervejaria', 'microcervejaria', 'fabrica de cerveja', 'fabrica de cervejas', 'cervejaria gourmet', 'choperia', 'choperias', 'casa de chopp', 'chopperia', 'cerveja craft', 'craft beer', 'cervejaria craft', 'cervejas especiais', 'casa da cerveja', 'mundo da cerveja', 'empório de cervejas', 'distribuidora de cervejas', 'distribuidora de bebidas', 'cervejaria escola', 'taproom', 'tap room', 'cerveja artesanal local', 'producao de cerveja', 'cerveja viva', 'cervejaria boutique', 'cerveja sem gluten', 'cerveja organica', 'cervejaria com restaurante'],
    'vinícolas': ['vinicola', 'vinícola', 'vinicolas', 'vinícolas', 'vinho', 'vinhos', 'producao de vinhos', 'produção de vinhos', 'cantina de vinhos', 'cantina vinicola', 'cantina vinícola', 'casa vinicola', 'casa vinícola', 'vinhedo', 'vinhedos', 'vinificacao', 'vinificação', 'vinho colonial', 'vinho artesanal', 'vinhos artesanais', 'vinho boutique', 'vinhos boutique', 'vinicola boutique', 'vinhos finos', 'fabrica de vinhos', 'fábrica de vinhos', 'producao artesanal de vinhos', 'roteiro do vinho', 'rota do vinho', 'vinho de uva', 'vinho tinto producao', 'espumante producao', 'espumantes', 'vinho organico producao', 'vinho orgânico produção', 'enologia', 'casa de vinhos producao', 'vinicola familiar', 'vinícola familiar'],
    'destilarias': ['destilaria', 'destilarias', 'cachaca', 'cachaça', 'cachacaria', 'cachaçaria', 'destilados', 'producao de cachaca', 'produção de cachaça', 'producao de destilados', 'produção de destilados', 'fabrica de cachaca', 'fábrica de cachaça', 'alambique', 'alambiques', 'destilaria artesanal', 'cachaca artesanal', 'cachaça artesanal', 'cachaca premium', 'cachaça premium', 'cachacaria artesanal', 'cachaca envelhecida', 'cachaça envelhecida', 'aguardente', 'aguardente artesanal', 'gin artesanal', 'destilaria de gin', 'destilaria de rum', 'rum artesanal', 'whisky artesanal', 'destilaria de whisky', 'producao de aguardente', 'fabricante de cachaca', 'engenho de cachaca', 'casa da cachaca', 'casa da cachaça', 'mundo da cachaca', 'cachacaria boutique'],
    'torrefadoras de café': ['torrefadora', 'torrefadoras', 'torrefacao de cafe', 'torrefação de café', 'torrefadora de cafe', 'torrefadora de café', 'cafe torrado', 'café torrado', 'cafe torrado e moido', 'café torrado e moído', 'industria de cafe', 'indústria de café', 'fabrica de cafe', 'fábrica de café', 'cafe especial', 'café especial', 'cafe gourmet', 'café gourmet', 'cafe artesanal', 'café artesanal', 'cafes especiais', 'cafés especiais', 'micro torrefacao', 'micro torrefação', 'roastery', 'coffee roasters', 'cafe em graos', 'café em grãos', 'cafe moido', 'café moído', 'producao de cafe', 'produção de café', 'beneficiamento de cafe', 'beneficiamento de café', 'distribuidora de cafe', 'comercio de cafe', 'café especialty', 'cafe de origem', 'café de origem', 'fazenda de cafe torrefacao'],

    // ===== GRANDES REDES DE SUPERMERCADOS (contas-chave) =====
    'grandes redes de supermercados': ['zaffari', 'bourbon supermercado', 'bourbon supermercados', 'comercial zaffari', 'stok center', 'unidasul', 'rissul', 'macromix', 'supermercados andreazza', 'andreazza supermercados', 'grupo imec', 'imec supermercados', 'supermercados imec', 'asun supermercados', 'supermercados asun', 'master supermercados', 'supermercados master', 'peruzzo', 'libraga', 'libraga brandao', 'libraga brandão', 'rede vivo', 'rancho atacadista', 'boa vista supermercados', 'supermercados boa vista', 'guanabara supermercados', 'supermercados guanabara', 'nicolini', 'fort atacadista', 'atacadao', 'atacadão', 'carrefour', 'sams club', "sam's club", 'bistek', 'passarela supermercados', 'supermercados passarela', 'via atacadista', 'baklizi', 'cotripal', 'rede super'],

    // ===== PRODUTOS NATURAIS E SAUDÁVEIS =====
    'lojas de produtos naturais': ['produtos naturais', 'produto natural', 'loja de produtos naturais', 'lojas de produtos naturais', 'casa de produtos naturais', 'casa dos produtos naturais', 'loja natural', 'loja de naturais', 'casa natural', 'casa do natural', 'casa naturalista', 'mundo natural', 'mundo dos naturais', 'imperio natural', 'império natural', 'reino natural', 'ponto natural', 'espaco natural', 'espaço natural', 'espaco vida natural', 'vida natural', 'vida saudavel', 'vida saudável', 'viva natural', 'viva bem natural', 'bem estar natural', 'natural shop', 'natural store', 'natural life', 'nature center', 'naturalis', 'naturalle', 'natus', 'naturaleza', 'natural food', 'natural foods', 'health food', 'health shop', 'natu', 'naturama', 'natuvida', 'naturalmente', 'so natural', 'só natural', 'puro natural', 'natural e saudavel', 'natural e saudável', 'emporio natural', 'empório natural', 'emporio saudavel', 'empório saudável', 'emporio organico', 'empório orgânico', 'emporio da saude', 'empório da saúde', 'casa da saude natural', 'casa de saude natural', 'produtos organicos', 'produtos orgânicos', 'loja de organicos', 'loja de orgânicos', 'loja organica', 'loja orgânica', 'alimentos naturais', 'alimentos organicos', 'alimentos orgânicos', 'alimentos saudaveis', 'alimentos saudáveis', 'alimentacao natural', 'alimentação natural', 'alimentacao saudavel', 'alimentação saudável', 'produtos a granel', 'loja a granel', 'loja de granel', 'casa do granel', 'granel saudavel', 'mundo dos graos', 'mundo dos grãos', 'casa dos graos', 'casa dos grãos', 'casa de cereais', 'graos e cereais', 'grãos e cereais', 'cereais e graos', 'castanhas e nozes', 'frutas secas e castanhas', 'nuts e castanhas', 'casa das castanhas', 'casa do mel', 'mel e derivados', 'produtos apicolas', 'produtos apícolas', 'casa de chas', 'casa de chás', 'casa do cha', 'casa do chá', 'loja de chas', 'loja de chás', 'ervas medicinais', 'casa das ervas', 'mundo das ervas', 'ervanaria', 'ervanario', 'ervanário', 'ervas e temperos', 'chas e ervas', 'chás e ervas', 'fitoterapicos', 'fitoterápicos', 'produtos fitoterapicos', 'fitoterapia', 'homeopatia natural', 'suplementos naturais', 'suplementacao natural', 'suplementação natural', 'produtos integrais', 'alimentos integrais', 'linha integral saudavel', 'sem gluten', 'sem glúten', 'gluten free', 'sem lactose', 'lactose free', 'zero lactose', 'low carb loja', 'produtos veganos', 'loja vegana', 'emporio vegano', 'empório vegano', 'produtos vegetarianos', 'produtos funcionais', 'nutricao natural', 'nutrição natural', 'saude e bem estar loja', 'saúde e bem estar loja', 'terra natural', 'flor natural produtos', 'raiz natural', 'semente natural loja', 'organic shop', 'bio loja', 'bio natural', 'biosabor', 'biovida', 'vitalidade natural', 'equilibrio natural', 'equilíbrio natural', 'natureza viva', 'sabor da natureza', 'sabor natural', 'delicias naturais', 'delícias naturais', 'armazem natural', 'armazém natural', 'armazem saudavel', 'armazém saudável', 'armazem organico', 'armazém orgânico', 'mercearia natural', 'mercado natural', 'feira natural', 'quitanda natural'],
    'lojas de suplementos': ['suplementos', 'loja de suplementos', 'suplemento alimentar', 'suplementos alimentares', 'whey', 'whey protein', 'casa de suplementos', 'mundo dos suplementos', 'mundo do suplemento', 'rei dos suplementos', 'imperio dos suplementos', 'suplementos esportivos', 'nutricao esportiva', 'loja de nutricao esportiva', 'suplementos para atletas', 'creatina', 'bcaa', 'pre treino', 'pré-treino', 'mass gainer', 'hipercaloricos', 'casa do whey', 'casa do atleta', 'mundo fitness suplementos', 'suplementos importados', 'suplementos naturais', 'distribuidora de suplementos', 'loja fitness', 'fitness suplementos', 'nutricionais esportivos', 'comercio de suplementos', 'shopping dos suplementos'],
    'lojas veganas': ['vegano', 'vegana', 'veganos', 'veganas', 'produtos veganos', 'loja vegana', 'lojas veganas', 'mercado vegano', 'emporio vegano', 'empório vegano', 'restaurante vegano produto', 'casa vegana', 'mundo vegano', 'vegan store', 'vegan shop', 'alimentos veganos', 'cosmeticos veganos', 'cosméticos veganos', 'sapatos veganos', 'roupas veganas', 'queijos veganos', 'leite vegetal', 'leites vegetais', 'proteina vegetal', 'proteína vegetal', 'cruelty free', 'organicos veganos', 'orgânicos veganos', 'plant based loja', 'loja plant based', 'doces veganos loja', 'sorvete vegano', 'chocolate vegano', 'pao vegano loja', 'pão vegano loja', 'casa de produtos veganos', 'distribuidora vegana'],
    'hortifrútis': ['hortifruti', 'hortifrúti', 'hortifrutis', 'hortifrútis', 'hortifrutigranjeiro', 'hortifrutigranjeiros', 'frutas', 'frutas e verduras', 'verduras', 'verduras e legumes', 'legumes', 'legumes e frutas', 'sacolao', 'sacolão', 'sacoloes', 'sacolões', 'feira coberta', 'feira permanente', 'mercadinho de hortifruti', 'mercadinho de hortifrúti', 'comercio de frutas', 'comércio de frutas', 'comercio de hortifrutigranjeiro', 'comércio de hortifrutigranjeiros', 'casa do hortifruti', 'casa do hortifrúti', 'mundo do hortifruti', 'mundo do hortifrúti', 'rei das frutas', 'imperio das frutas', 'império das frutas', 'horticultura comercio', 'horticultura comércio', 'casa das frutas', 'casa das verduras', 'feira do produtor frutas', 'distribuidora de hortifruti', 'distribuidora de hortifrúti', 'depósito de hortifruti', 'depósito de hortifrúti', 'centro de distribuicao hortifruti', 'centro de distribuição hortifrúti', 'mercado de hortifruti', 'mercado de hortifrúti', 'hortifruti gourmet', 'hortifrúti gourmet', 'hortifruti premium', 'hortifrúti premium', 'hortifruti organico', 'hortifrúti orgânico', 'hortifruti varejao', 'hortifrúti varejão', 'varejao', 'varejão'],

    // ===== CESTAS BÁSICAS =====
    'cestas básicas': ['cestas basicas', 'cesta basica', 'cestas de alimentos', 'cesta de alimentos', 'distribuidora de cestas', 'distribuidora de alimentos', 'atacado de alimentos', 'kits de alimentos', 'cestas natalinas', 'cesta natalina', 'fornecedor de cestas', 'cestas corporativas', 'cesta corporativa', 'cestas de natal', 'cesta de natal', 'empresa de cestas', 'fornecedor de cestas basicas', 'fornecedor de cestas básicas', 'kit alimentacao', 'kit alimentação', 'cesta natalina empresa', 'cestas para empresas', 'cesta de natal empresa', 'kits de alimentos empresa', 'cestas para funcionarios', 'cestas para funcionários'],

    // ===== EDUCAÇÃO =====
    'escolas': ['escola', 'colegio', 'ensino', 'centro educacional', 'instituto educacional'],
    'escolas e cursos': ['escola', 'escolas', 'curso', 'cursos', 'centro educacional', 'centro de ensino', 'instituicao de ensino', 'instituição de ensino', 'colegio', 'colégio', 'colégios', 'ensino', 'educacao', 'educação', 'centro de aprendizagem', 'instituto educacional', 'centro de capacitacao', 'centro de capacitação', 'escola particular', 'escola privada', 'escola tecnica', 'escola técnica', 'escola de idiomas', 'escola profissionalizante', 'centro de formacao', 'centro de formação', 'academia educacional', 'centro de estudos', 'curso livre', 'cursos livres', 'curso online', 'cursos online', 'ead', 'ensino a distancia', 'ensino à distância', 'escola de ensino fundamental', 'escola de ensino medio', 'escola de ensino médio', 'escola infantil', 'escolas e cursos livres'],
    'escolas de idiomas': ['escola de idiomas', 'escolas de idiomas', 'curso de idiomas', 'cursos de idiomas', 'curso de ingles', 'cursos de ingles', 'curso de espanhol', 'curso de frances', 'curso de alemao', 'curso de italiano', 'curso de japones', 'curso de mandarim', 'curso de portugues', 'idiomas', 'centro de idiomas', 'instituto de idiomas', 'wizard idiomas', 'cna idiomas', 'ccaa', 'fisk', 'cultura inglesa', 'wise up', 'kumon ingles', 'yazigi', 'english school', 'language school', 'escola bilingue idiomas', 'curso de ingles online', 'aulas de ingles', 'aulas de espanhol', 'aulas de frances', 'professor de ingles particular', 'instituto de linguas'],
    'escolas de música': ['escola de musica', 'escolas de musica', 'aula de musica', 'aulas de musica', 'conservatorio', 'conservatorios', 'aulas de violao', 'aulas de piano', 'aulas de bateria', 'aulas de guitarra', 'aulas de violino', 'aulas de canto', 'aulas de teclado', 'aulas de saxofone', 'aulas de flauta', 'aulas de contrabaixo', 'aulas de cavaquinho', 'curso de musica', 'cursos de musica', 'professor de musica', 'estudio de aulas de musica', 'centro de musica', 'instituto de musica', 'academia musical', 'escola de canto', 'escola de violao', 'escola de piano', 'escola de bateria', 'escola de guitarra', 'musicalizacao infantil', 'aulas particulares de musica', 'curso de luthier', 'professor de violao'],
    'autoescolas': ['autoescola', 'autoescolas', 'auto escola', 'auto escolas', 'centro de formacao de condutores', 'cfc', 'cfcs', 'autoescola completa', 'autoescola popular', 'autoescola express', 'autoescola digital', 'autoescola online', 'aula de direcao', 'aulas de direcao', 'curso de direcao defensiva', 'reciclagem de habilitacao', 'curso de cnh', 'cnh', 'primeira habilitacao', 'mudanca de categoria', 'curso teorico cnh', 'aulas praticas cnh', 'autoescola motos', 'autoescola carros', 'autoescola caminhao', 'autoescola onibus', 'autoescola para deficientes', 'simulador de direcao', 'curso para taxista', 'curso para mototaxista', 'curso para condutor de transporte escolar', 'curso de transporte de cargas perigosas'],

    // ===== ESPORTES =====
    'academias': ['academia', 'academias', 'academia de ginastica', 'academia de ginástica', 'academia de musculacao', 'academia de musculação', 'crossfit', 'box de crossfit', 'academia de crossfit', 'academia 24h', 'academia popular', 'academia premium', 'smart fit', 'bio ritmo', 'bodytech', 'rede de academias', 'franquia de academia', 'academia feminina', 'academia funcional', 'treinamento funcional', 'academia de pilates', 'estudio de pilates', 'estúdio de pilates', 'academia de yoga', 'estudio de yoga', 'academia de spinning', 'estudio de spinning', 'academia de boxe', 'academia de muay thai', 'academia de jiu jitsu', 'academia de mma', 'academia de luta', 'academia de artes marciais', 'academia esportiva', 'academia de natacao', 'academia de natação', 'centro de treinamento', 'studio de treinamento', 'academia high end', 'academia low cost', 'treinamento personalizado', 'personal trainer studio', 'academia para terceira idade', 'academia kids', 'academia 24 horas'],
    'escolinhas de futebol': ['escolinha de futebol', 'escolinhas de futebol', 'escola de futebol', 'escolas de futebol', 'futebol infantil', 'centro de treinamento de futebol', 'centro de formacao de futebol', 'projeto de futebol', 'projeto social de futebol', 'craque do futuro', 'escolinha de futebol infantil', 'escolinha de base', 'escolinha de futsal', 'escola de futsal', 'futsal infantil', 'escolinha de futebol society', 'futebol society infantil', 'futebol de base', 'academia de futebol', 'centro esportivo futebol', 'instituto de futebol', 'escola de goleiros', 'escolinha de futebol feminino', 'futebol feminino', 'futebol kids', 'pequenos craques', 'escolinha esportiva', 'iniciacao esportiva futebol', 'aulas de futebol', 'professor de futebol', 'treinador de futebol', 'futebol categoria de base', 'futebol mirim'],
    'escolinhas de basquete': ['escolinha de basquete', 'escolinhas de basquete', 'escola de basquete', 'escolas de basquete', 'basquete infantil', 'basquetebol infantil', 'basquetebol', 'centro de treinamento de basquete', 'aulas de basquete', 'professor de basquete', 'treinador de basquete', 'iniciacao basquete', 'iniciação basquete', 'projeto de basquete', 'projeto social de basquete', 'academia de basquete', 'centro esportivo basquete', 'instituto de basquete', 'basquete categoria de base', 'basquete de base', 'craque do basquete', 'escolinha de basquete infantil', 'escolinha de basquete kids', 'basquete kids', 'escolinha de basquete feminino', 'basquete feminino base', 'basquete masculino base', 'basquete escolar', 'escola de basquete kids', 'escolinha basquetebol', 'aula de basquetebol', 'escolinha de mini basquete', 'mini basquete'],
    'escolinhas de natação': ['escolinha de natacao', 'escolinha de natação', 'escola de natacao', 'escola de natação', 'escolas de natacao', 'natacao', 'natação', 'aulas de natacao', 'aulas de natação', 'curso de natacao', 'curso de natação', 'piscina', 'piscinas', 'piscina aquecida', 'piscinas aquecidas', 'academia de natacao', 'academia de natação', 'centro de natacao', 'centro de natação', 'natacao infantil', 'natação infantil', 'natacao adulto', 'natação adulto', 'natacao para bebes', 'natação para bebês', 'hidroginastica', 'hidroginástica', 'aulas aquaticas', 'aulas aquáticas', 'esportes aquaticos', 'esportes aquáticos', 'clube de natacao', 'clube de natação', 'instrutor de natacao', 'instrutor de natação', 'professor de natacao', 'professor de natação', 'natacao competicao', 'natação competição'],
    'escolinhas de artes marciais': ['artes marciais', 'academia de luta', 'jiu jitsu', 'karate', 'judo'],
    'arenas de beach tennis': ['beach', 'beach tennis', 'arena de beach', 'quadra de beach', 'arena beach', 'quadra beach tennis', 'clube de beach', 'centro de beach tennis', 'beach arena', 'quadra de areia beach', 'complexo de beach tennis', 'arena esportiva beach'],
    'quadras de tênis': ['quadra de tenis', 'quadras de tenis', 'quadra de tênis', 'tenis', 'tênis', 'clube de tenis', 'clube de tênis', 'arena de tenis', 'arena de tênis', 'centro de tenis', 'centro de tênis', 'academia de tenis', 'academia de tênis', 'aulas de tenis', 'aulas de tênis', 'professor de tenis', 'tennis center', 'tennis club', 'escola de tenis', 'escola de tênis', 'tenis indoor', 'tênis indoor', 'tenis outdoor', 'quadra saibro', 'quadra de saibro', 'quadra dura tenis', 'racquet center', 'esporte tenis', 'centro esportivo tenis', 'centro esportivo tênis', 'tenis infantil', 'tênis infantil', 'tenis adulto aulas', 'tenis profissional', 'campeonato de tenis', 'arena tennis', 'arena clube tennis'],
    'clubes esportivos': ['clube', 'clube esportivo', 'clube recreativo', 'clube social', 'associacao esportiva', 'clube social esportivo', 'associacao desportiva', 'associação desportiva', 'centro de lazer', 'clube de campo', 'clube aquatico', 'clube aquático', 'centro esportivo social', 'clube de lazer esportivo', 'associacao esportiva social'],
    'lojas de material esportivo': ['material esportivo', 'materiais esportivos', 'artigos esportivos', 'loja de artigos esportivos', 'loja de material esportivo', 'lojas esportivas', 'centauro', 'netshoes', 'decathlon', 'world tenis', 'mundo do esporte', 'rei do esporte', 'casa do esporte', 'esportes loja', 'comercio de artigos esportivos', 'loja de uniformes esportivos', 'uniformes esportivos', 'tênis esportivo', 'chuteiras', 'bolas esportivas', 'roupas esportivas loja', 'loja fitness moda', 'equipamentos esportivos', 'loja de academia equipamento', 'artigos para academia', 'lojas de surf', 'lojas de skate', 'lojas de ciclismo', 'artigos de pesca', 'loja de pesca esportiva', 'loja de camping', 'artigos para camping', 'loja de luta', 'artigos para artes marciais'],

    // ===== HOSPEDAGEM =====
    'hotéis': ['hotel', 'hoteis', 'hotéis', 'pousada', 'pousadas', 'hospedagem', 'hospedagens', 'resort', 'resorts', 'resort all inclusive', 'apart hotel', 'apart-hotel', 'apart-hoteis', 'apart-hotéis', 'flat', 'flats', 'hostel', 'hostels', 'albergue', 'albergues', 'hotel boutique', 'boutique hotel', 'hotel fazenda', 'hotel-fazenda', 'hotel rural', 'hotel ecologico', 'hotel ecológico', 'eco hotel', 'eco resort', 'hotel executivo', 'business hotel', 'hotel premium', 'hotel de luxo', 'hotel 5 estrelas', 'hotel 4 estrelas', 'hotel 3 estrelas', 'hotel economico', 'hotel econômico', 'hotel de aeroporto', 'hotel rodoviario', 'hotel rodoviário', 'hotel familiar', 'hotel romantico', 'hotel romântico', 'hotel para casais', 'pousada familiar', 'pousada romantica', 'pousada romântica', 'pousada de praia', 'pousada de campo', 'pousada de serra', 'chales', 'chalés', 'cabanas hospedagem', 'glamping', 'camping hospedagem', 'bed and breakfast hospedagem', 'b&b hospedagem'],
    'hotéis e pousadas': ['hotel', 'hoteis', 'hotéis', 'pousada', 'pousadas', 'hospedagem', 'hospedaria', 'hotel boutique', 'hotel fazenda', 'hotel pousada', 'hotel resort', 'resort', 'eco hotel', 'eco pousada', 'pousada charme', 'pousada de charme', 'hotel executivo', 'hotel de praia', 'pousada de praia', 'hotel rural', 'pousada rural', 'hotel design', 'hotel familia', 'hotel família', 'pousada familiar', 'pousada chales', 'pousada chalés', 'chales para temporada', 'apart hotel', 'apart-hotel', 'flat', 'flat servico', 'hotel cinco estrelas', 'hotel quatro estrelas', 'pousada serra', 'pousada montanha', 'hotel turistico', 'hotel turístico', 'pousada economica', 'pousada econômica', 'pousada hotel'],

    // ===== GRÁFICA E COMUNICAÇÃO VISUAL =====
    'gráficas': ['grafica', 'comunicacao visual', 'impressao', 'offset', 'digital'],
    'comunicação visual': ['comunicacao visual', 'comunicação visual', 'letreiro', 'placa', 'fachada', 'letreiros', 'placas', 'fachadas', 'letreiros luminosos', 'fachadas comerciais', 'fachadas em acm', 'fachadas acm', 'placas em acm', 'placas em acrilico', 'placas em acrílico', 'plotagem', 'plotagem em vinil', 'adesivagem', 'adesivagem de veículos', 'adesivagem de veiculos', 'envelopamento', 'envelopamento de veículos', 'envelopamento de veiculos', 'recorte de vinil', 'sinalização visual', 'sinalizacao visual', 'sinalização interna', 'sinalização externa', 'banners', 'banner publicitário', 'banner publicitario', 'wind banner', 'totem promocional', 'totem de comunicação', 'displays promocionais', 'pdv displays', 'comunicação visual loja', 'casa da comunicação visual', 'agência de comunicação visual', 'agencia de comunicacao visual', 'gráfica e comunicação visual', 'grafica e comunicacao visual', 'fachadas e letreiros', 'iluminação para fachada'],
    'impressão digital': ['impressao digital', 'impressão digital', 'plotagem', 'plotagens', 'banner', 'banners', 'banner publicitario', 'banner publicitário', 'lona impressa', 'plotagem de banner', 'plotagem em vinil', 'plotagem de envelopamento', 'envelopamento', 'envelopamento de veiculos', 'envelopamento de veículos', 'adesivo plotter', 'plotter de impressao', 'plotter de impressão', 'plotter de recorte', 'impressao em grande formato', 'impressão em grande formato', 'impressao gigante', 'impressão gigante', 'impressao de banner', 'impressão de banner', 'impressao de lona', 'impressão de lona', 'impressao em vinil', 'impressão em vinil', 'impressao em tecido', 'impressão em tecido', 'wide format', 'large format printing', 'banner backlight', 'banner blackout', 'comunicacao visual impressa', 'comunicação visual impressa', 'producao grafica digital', 'produção gráfica digital'],
    'serigrafias': ['serigrafia', 'serigrafias', 'silk screen', 'silkscreen', 'silk', 'serigrafia digital', 'serigrafia textil', 'estamparia silk', 'serigrafia em camisetas', 'serigrafia em tecidos', 'serigrafia em adesivos', 'serigrafia em vidros', 'serigrafia em metais', 'serigrafia em plasticos', 'serigrafia industrial', 'serigrafia personalizada', 'serigrafia automotiva', 'serigrafia em geral', 'serigrafia para brindes', 'serigrafia para uniformes', 'serigrafia de embalagens', 'silk artesanal', 'silk profissional', 'serigrafia rotativa', 'serigrafia plana', 'estampa silk', 'tela serigrafica', 'fabrica de serigrafia', 'serigrafica', 'serigraficas', 'arte em serigrafia', 'estudio de serigrafia'],
    'estamparias': ['estamparia', 'estamparias', 'sublimacao', 'transfer', 'estamparia digital', 'estamparia em camisetas', 'estamparia textil', 'estamparia em tecidos', 'estamparia personalizada', 'estamparia industrial', 'estamparia para uniformes', 'estamparia em adesivos', 'estamparia para brindes', 'estamparia para canecas', 'sublimacao em camisetas', 'sublimacao em canecas', 'sublimacao textil', 'estampa por sublimacao', 'estampa por transfer', 'transfer em camisetas', 'transfer em canecas', 'transfer em tecidos', 'transfer laser', 'estampa laser', 'estampa dtf', 'dtf', 'estampa direct to garment', 'estampa em camisas', 'fabrica de estampas', 'estamparias rotativas', 'estamparia para confeccoes', 'estamparia para moda'],
    'editoras': ['editora', 'editoras', 'editorial', 'publicacao', 'casa editorial', 'editora de livros', 'editora de revistas', 'editora universitaria', 'editora juridica', 'editora cientifica', 'editora educacional', 'editora infantil', 'editora literaria', 'editora religiosa', 'editora gospel', 'editora catolica', 'editora evangelica', 'casa publicadora', 'casa publicadora dos livros', 'editora e grafica', 'grupo editorial', 'editora independente', 'editora boutique', 'editora academica', 'editora tecnica', 'editora medica', 'editora de quadrinhos', 'editora de partituras', 'self publishing', 'autopublicacao', 'editora digital', 'publicacao de livros'],
    'cartonagem': ['cartonagem', 'cartonagens', 'caixas de papelao', 'caixas de papelão', 'embalagens de papelao', 'embalagens de papelão', 'industria de cartonagem', 'indústria de cartonagem', 'fabrica de cartonagem', 'fábrica de cartonagem', 'fabrica de caixas', 'fábrica de caixas', 'caixa de papelao personalizada', 'caixa de papelão personalizada', 'caixa para presente', 'caixa rigida', 'caixa rígida', 'caixa de joias cartonagem', 'caixa promocional', 'caixa display', 'caixa expositora', 'expositor de papelao', 'expositor de papelão', 'cartonagem industrial', 'cartonagem grafica', 'cartonagem gráfica', 'embalagem rigida', 'embalagem rígida', 'embalagens promocionais cartonagem', 'caixa kit cartonagem', 'kit cartonagem', 'caixa de cartao', 'caixa de cartão', 'caixa de papel cartao', 'caixa de papel cartão', 'fabricante de cartonagem', 'caixas para empresa cartonagem'],

    // ===== TÊXTIL E MALHARIAS (extras já cobertos acima) =====

    // ===== METALURGIA E SIDERURGIA =====
    'metalúrgicas': ['metalurgica', 'metalúrgica', 'metalurgicas', 'metalurgia', 'fundicao', 'fundição', 'usinagem', 'caldeiraria', 'serralheria', 'industria metalurgica', 'indústria metalúrgica', 'fabrica metalurgica', 'fábrica metalúrgica', 'metalmecanica', 'metalmecânica', 'industria metalmecanica', 'indústria metalmecânica', 'estamparia', 'estampagem', 'corte e dobra de metais', 'usinagem cnc', 'torno mecanico', 'torno mecânico', 'fresagem', 'solda industrial', 'solda mig mag', 'tratamento termico', 'tratamento térmico', 'galvanoplastia', 'pintura industrial metalurgica', 'inox industria', 'industria de aco', 'indústria de aço'],
    'serralherias': ['serralheria', 'serralherias', 'serralheiro', 'portoes', 'portões', 'grades', 'esquadrias metalicas', 'esquadrias metálicas', 'serralheria de aluminio', 'serralheria de alumínio', 'serralheria de ferro', 'serralheria artistica', 'serralheria artística', 'serralheria de inox', 'serralheria predial', 'serralheria industrial', 'portoes automaticos', 'portões automáticos', 'cercas metalicas', 'gradil', 'guarda corpo', 'guarda-corpo', 'corrimao metalico', 'corrimão metálico', 'estruturas metalicas serralheria', 'escadas metalicas', 'fabricacao de portoes', 'fabricação de portões', 'manutencao de portoes', 'manutenção de portões', 'serralheria sob medida'],
    'empresas de solda': ['solda', 'soldagem', 'soldador', 'oficina de solda', 'serviço de solda', 'servico de solda', 'solda industrial', 'solda mig', 'solda tig', 'solda eletrodo', 'solda eletrodo revestido', 'solda mag', 'solda oxiacetilenica', 'solda oxiacetilênica', 'solda em aluminio', 'solda em alumínio', 'solda em inox', 'solda de inox', 'solda de aluminio', 'solda em ferro fundido', 'solda em chapas', 'solda em estruturas metalicas', 'solda em estruturas metálicas', 'solda especial', 'solda a domicilio', 'solda a domicílio', 'solda 24 horas', 'oficina de soldagem', 'empresa de solda', 'serviços de soldagem', 'servicos de soldagem', 'reparos por solda', 'caldeiraria e solda', 'serralheria solda', 'solda mig mag', 'solda automatizada', 'soldagem industrial', 'soldagem especializada'],
    'caldeirarias': ['caldeiraria', 'caldeirarias', 'caldeireiro', 'vasos de pressao', 'vasos de pressão', 'fabrica de caldeiras', 'fábrica de caldeiras', 'caldeiraria pesada', 'caldeiraria leve', 'caldeiraria industrial', 'caldeiraria sob medida', 'tanques industriais', 'reservatorios industriais', 'reservatórios industriais', 'silos metalicos', 'silos metálicos', 'tubulacoes industriais', 'tubulações industriais', 'tubulacao industrial', 'tubulação industrial', 'flanges industriais', 'estrutura metalica caldeiraria', 'estrutura metálica caldeiraria', 'soldagem caldeiraria', 'caldeiraria de inox', 'caldeiraria em aco carbono', 'caldeiraria em aço carbono', 'duto industrial caldeiraria', 'silo de armazenamento metalico', 'fabricacao de tanques', 'fabricação de tanques', 'fabricacao de vasos de pressao', 'manutencao de caldeiraria', 'manutenção de caldeiraria', 'caldeiraria nr13', 'projetos de caldeiraria', 'caldeiraria pesada industrial', 'fabricante de equipamentos caldeiraria', 'caldeiraria mecanica', 'caldeiraria mecânica'],
    'usinagens': ['usinagem', 'usinagens', 'usinagem industrial', 'usinagem cnc', 'torno cnc', 'fresa cnc', 'centro de usinagem', 'usinagem de precisao', 'usinagem de precisão', 'torno mecanico', 'torno mecânico', 'fresadora industrial', 'usinagem de pecas', 'usinagem de peças', 'usinagem sob medida', 'usinagem em aco', 'usinagem em aço', 'usinagem em aluminio', 'usinagem em alumínio', 'usinagem em latao', 'usinagem em latão', 'retifica', 'retífica', 'retifica industrial', 'retífica industrial', 'retifica de motores', 'retífica de motores', 'caldeiraria e usinagem', 'metalurgica e usinagem', 'metalúrgica e usinagem', 'solda e usinagem', 'industria de usinagem', 'indústria de usinagem', 'servicos de usinagem', 'serviços de usinagem', 'usinagem pesada', 'usinagem de eixos', 'usinagem de engrenagens', 'torno automatico', 'torno automático', 'fabrica de pecas usinadas', 'tornearia mecanica', 'tornearia mecânica'],
    'estruturas metálicas': ['estruturas metalicas', 'estruturas metálicas', 'estrutura metalica', 'estrutura metálica', 'metalurgica', 'metalúrgica', 'metalfer', 'estruforte', 'galpao metalico', 'galpão metálico', 'serralheria industrial', 'caldeiraria', 'caldeireiro', 'aco estrutural', 'aço estrutural', 'perfis metalicos', 'perfis metálicos', 'telhado metalico', 'telhado metálico', 'cobertura metalica', 'cobertura metálica', 'mezanino metalico', 'mezanino metálico', 'tesoura metalica', 'steel deck', 'fabricante de estruturas', 'montagem de estruturas', 'engenharia metalica', 'engenharia metálica', 'galpao em aco', 'galpão em aço', 'vigas metalicas', 'vigas metálicas', 'colunas metalicas', 'colunas metálicas', 'escada metalica', 'escada metálica', 'passarela metalica', 'estrutura tubular', 'ponte rolante'],

    // ===== USINAGEM DE PRECISÃO (COMPRADORES de serviços de usinagem, não usinagens) =====
    'usinagem de precisão': ['industria de maquinas', 'indústria de máquinas', 'fabrica de maquinas', 'fábrica de máquinas', 'maquinas e equipamentos', 'máquinas e equipamentos', 'equipamentos industriais', 'maquinas industriais', 'máquinas industriais', 'maquinas especiais', 'máquinas especiais', 'fabricacao de maquinas', 'fabricação de máquinas', 'maquinas ferramenta', 'máquinas ferramenta', 'implementos agricolas', 'implementos agrícolas', 'maquinas agricolas', 'máquinas agrícolas', 'equipamentos agricolas', 'equipamentos agrícolas', 'colheitadeiras', 'tratores', 'autopecas', 'autopeças', 'industria de autopecas', 'indústria de autopeças', 'componentes automotivos', 'sistemas automotivos', 'pecas automotivas', 'peças automotivas', 'industria automotiva', 'indústria automotiva', 'montadora', 'sistemas hidraulicos', 'sistemas hidráulicos', 'hidraulica industrial', 'hidráulica industrial', 'pneumatica industrial', 'pneumática industrial', 'cilindros hidraulicos', 'cilindros hidráulicos', 'bombas industriais', 'valvulas industriais', 'válvulas industriais', 'compressores industriais', 'redutores', 'motoredutores', 'engrenagens', 'transmissao mecanica', 'transmissão mecânica', 'equipamentos medicos', 'equipamentos médicos', 'equipamentos hospitalares', 'industria ferroviaria', 'indústria ferroviária', 'equipamentos ferroviarios', 'equipamentos ferroviários', 'vagoes ferroviarios', 'vagões ferroviários', 'industria aeronautica', 'indústria aeronáutica', 'componentes aeronauticos', 'componentes aeronáuticos', 'aeroespacial', 'eletronica industrial', 'eletrônica industrial', 'equipamentos eletronicos industriais', 'equipamentos eletrônicos industriais', 'automacao industrial', 'automação industrial', 'industria metalmecanica', 'indústria metalmecânica', 'fabricante de equipamentos', 'equipamentos de movimentacao', 'equipamentos de movimentação', 'ponte rolante', 'guindastes', 'elevadores industriais', 'maquinas de embalagem', 'máquinas de embalagem', 'maquinas para alimentos', 'máquinas para alimentos', 'equipamentos de mineracao', 'equipamentos de mineração', 'equipamentos petroliferos', 'equipamentos petrolíferos', 'refrigeracao industrial', 'refrigeração industrial'],
    'usinagem de precisao': ['industria de maquinas', 'indústria de máquinas', 'fabrica de maquinas', 'fábrica de máquinas', 'maquinas e equipamentos', 'máquinas e equipamentos', 'equipamentos industriais', 'maquinas industriais', 'máquinas industriais', 'maquinas especiais', 'máquinas especiais', 'fabricacao de maquinas', 'fabricação de máquinas', 'maquinas ferramenta', 'máquinas ferramenta', 'implementos agricolas', 'implementos agrícolas', 'maquinas agricolas', 'máquinas agrícolas', 'equipamentos agricolas', 'equipamentos agrícolas', 'colheitadeiras', 'tratores', 'autopecas', 'autopeças', 'industria de autopecas', 'indústria de autopeças', 'componentes automotivos', 'sistemas automotivos', 'pecas automotivas', 'peças automotivas', 'industria automotiva', 'indústria automotiva', 'montadora', 'sistemas hidraulicos', 'sistemas hidráulicos', 'hidraulica industrial', 'hidráulica industrial', 'pneumatica industrial', 'pneumática industrial', 'cilindros hidraulicos', 'cilindros hidráulicos', 'bombas industriais', 'valvulas industriais', 'válvulas industriais', 'compressores industriais', 'redutores', 'motoredutores', 'engrenagens', 'transmissao mecanica', 'transmissão mecânica', 'equipamentos medicos', 'equipamentos médicos', 'equipamentos hospitalares', 'industria ferroviaria', 'indústria ferroviária', 'equipamentos ferroviarios', 'equipamentos ferroviários', 'vagoes ferroviarios', 'vagões ferroviários', 'industria aeronautica', 'indústria aeronáutica', 'componentes aeronauticos', 'componentes aeronáuticos', 'aeroespacial', 'eletronica industrial', 'eletrônica industrial', 'equipamentos eletronicos industriais', 'equipamentos eletrônicos industriais', 'automacao industrial', 'automação industrial', 'industria metalmecanica', 'indústria metalmecânica', 'fabricante de equipamentos', 'equipamentos de movimentacao', 'equipamentos de movimentação', 'ponte rolante', 'guindastes', 'elevadores industriais', 'maquinas de embalagem', 'máquinas de embalagem', 'maquinas para alimentos', 'máquinas para alimentos', 'equipamentos de mineracao', 'equipamentos de mineração', 'equipamentos petroliferos', 'equipamentos petrolíferos', 'refrigeracao industrial', 'refrigeração industrial'],

    // ===== ESQUADRIAS =====
    'fabricantes de esquadrias de alumínio': ['esquadrias de aluminio', 'esquadrias de alumínio', 'janelas de aluminio', 'janelas de alumínio', 'portas de aluminio', 'portas de alumínio', 'fabrica de esquadrias', 'fábrica de esquadrias', 'fachada de aluminio', 'fachada de alumínio', 'pele de vidro', 'vidracaria', 'vidraçaria', 'caixilho de aluminio', 'caixilho de alumínio', 'perfil de aluminio', 'perfil de alumínio', 'porta balcao', 'porta balcão', 'janela maxim ar', 'janela de correr', 'box de aluminio', 'box de alumínio', 'esquadrias sob medida', 'aluminio para construcao', 'alumínio para construção', 'sistemas de aluminio', 'sistemas de alumínio', 'vidros e esquadrias', 'serralheria de aluminio'],
    'fabricantes de esquadrias de madeira': ['esquadrias de madeira', 'janelas de madeira', 'portas de madeira', 'fabrica de esquadrias', 'fábrica de esquadrias', 'marcenaria', 'marcenaria industrial', 'portas internas', 'portas externas', 'janela de madeira macica', 'janela de madeira maciça', 'porta macica', 'porta maciça', 'venezianas de madeira', 'batentes de madeira', 'marcos de madeira', 'portas de correr', 'portas pivotantes', 'portas almofadadas', 'janelas guilhotina', 'esquadrias sob medida', 'madeireira esquadrias', 'industria de esquadrias', 'indústria de esquadrias', 'fabricante de portas', 'fabricante de janelas', 'aberturas de madeira', 'esquadrias artesanais', 'portas de eucalipto', 'portas de cedro'],

    // ===== INDÚSTRIAS =====
    'indústrias de alimentos': ['industria de alimentos', 'indústria de alimentos', 'fabrica de alimentos', 'fábrica de alimentos', 'alimenticia', 'alimentícia', 'alimentos industrializados', 'industria alimenticia', 'indústria alimentícia', 'fabricante de alimentos', 'agroindustria', 'agroindústria', 'processamento de alimentos', 'beneficiamento de alimentos', 'industria de food service', 'indústria de food service', 'alimentos prontos', 'alimentos congelados', 'alimentos desidratados', 'alimentos em po', 'alimentos em pó', 'industria de bebidas e alimentos', 'envase de alimentos', 'industria de paneficacao', 'industria de massas', 'industria de doces', 'industria de salgados', 'industria de conservas', 'food industry'],
    'indústrias de alimentos congelados': ['industria de congelados', 'indústria de congelados', 'fabrica de congelados', 'fábrica de congelados', 'alimentos congelados', 'congelados', 'congelados industriais', 'salgados congelados', 'pratos congelados', 'vegetais congelados', 'massas congeladas', 'carnes congeladas', 'frutos do mar congelados', 'sorvetes industriais', 'industria de salgados congelados', 'fabricante de congelados', 'industria frigorificada', 'frigorifico industrial', 'iqf', 'individual quick freezing', 'tunel de congelamento', 'túnel de congelamento', 'camara fria', 'câmara fria', 'linha de congelamento', 'envase de congelados', 'industria de pratos prontos', 'fabrica de pratos prontos', 'frozen food', 'industria food service congelados', 'lasanhas congeladas', 'pizzas congeladas'],
    'indústrias de laticínios': ['industria de laticinios', 'indústria de laticínios', 'fabrica de laticinios', 'fábrica de laticínios', 'laticinio', 'laticínio', 'industria de leite', 'indústria de leite', 'fabrica de queijo', 'fábrica de queijo', 'queijaria industrial', 'industria de iogurte', 'indústria de iogurte', 'fabrica de iogurte', 'industria de manteiga', 'indústria de manteiga', 'fabrica de manteiga', 'industria de requeijao', 'indústria de requeijão', 'fabrica de leite', 'fábrica de leite', 'industria de creme de leite', 'industria de leite condensado', 'industria de leite em po', 'indústria de leite em pó', 'industria de bebida lactea', 'indústria de bebida láctea', 'usina de beneficiamento de leite', 'laticinio cooperativa', 'industria de doce de leite', 'industria de queijos finos', 'indústria de queijos finos', 'industria de soro de leite', 'indústria de soro de leite', 'industria de mussarela', 'industria de coalhada', 'agroindustria de leite'],
    'indústrias de ração animal': ['industria de racao', 'indústria de ração', 'industria de racao animal', 'indústria de ração animal', 'fabrica de racao', 'fábrica de ração', 'fabricante de racao', 'fabricante de ração', 'fabrica de racao animal', 'industria de racao para caes', 'indústria de ração para cães', 'industria de racao para gatos', 'industria de racao para pets', 'industria de racao bovina', 'industria de racao suina', 'industria de racao para aves', 'industria de racao para frangos', 'industria de racao para galinhas', 'industria de racao para poedeiras', 'industria de racao para perus', 'industria de racao para coelhos', 'industria de racao para equinos', 'industria de racao para cavalos', 'industria de racao para peixes', 'industria de racao para tilapia', 'industria de racao para camaroes', 'industria de racao para suinos', 'industria de premix', 'industria de nucleo para racao', 'industria de concentrado animal', 'concentrado para racao', 'industria de racao premium', 'industria de racao super premium', 'industria de racao light', 'industria de racao filhote', 'industria de racao adulto', 'fabrica de racao bovina', 'fabrica de racao para pets', 'industria de racao medicada', 'industria de farinha animal', 'industria de subprodutos para racao', 'industria de pellets'],
    'indústrias de biscoitos': ['industria de biscoitos', 'indústria de biscoitos', 'fabrica de biscoitos', 'fábrica de biscoitos', 'biscoitos', 'biscoito', 'bolacha', 'bolachas', 'fabricante de biscoitos', 'industria de bolachas', 'indústria de bolachas', 'biscoito recheado', 'biscoito laminado', 'biscoito waffer', 'biscoito wafer', 'biscoito amanteigado', 'biscoito doce', 'biscoito salgado', 'industria de cookies', 'indústria de cookies', 'fabrica de cookies', 'industria de snacks', 'indústria de snacks', 'industria de panificacao seca', 'biscoito artesanal industria', 'biscoito industrializado', 'industria de biscoitos finos', 'fabrica de bolachas recheadas', 'industria de cracker', 'linha de biscoitos', 'linha de bolachas', 'industria de biscoito caseiro', 'fabricante de biscoitos finos'],
    'indústrias de pão de queijo': ['industria de pao de queijo', 'indústria de pão de queijo', 'fabrica de pao de queijo', 'fábrica de pão de queijo', 'fabricante de pao de queijo', 'fabricante de pão de queijo', 'industria de pao de queijo congelado', 'pao de queijo congelado', 'pão de queijo congelado', 'industria de salgados congelados pao de queijo', 'pao de queijo industrial', 'pao de queijo para revenda', 'industria de mistura para pao de queijo', 'mistura para pao de queijo', 'industria de pao de queijo recheado', 'pao de queijo recheado', 'pao de queijo gourmet', 'industria de pao de queijo gourmet', 'industria de pao de queijo mineiro', 'industria de pao de queijo tradicional', 'industria de pao de queijo light', 'industria de pao de queijo sem gluten', 'industria de pao de queijo congelado embalado', 'industria de pao de queijo a granel', 'industria de chipa', 'chipa industrial', 'industria de pao de mandioca', 'industria de polvilho azedo', 'industria de polvilho doce', 'industria de queijos para pao de queijo', 'linha de producao de pao de queijo', 'industria de bolinha de queijo', 'industria de pao de batata', 'industria de pao de queijo para food service', 'industria de pao de queijo recheado de bacon', 'industria de pao de queijo recheado de catupiry', 'industria de pao de queijo familia', 'industria de pao de queijo coquetel', 'industria de pao de queijo para congelamento'],
    'indústrias de cosméticos': ['industria de cosmeticos', 'indústria de cosméticos', 'fabrica de cosmeticos', 'fábrica de cosméticos', 'cosmeticos', 'cosméticos', 'fabricante de cosmeticos', 'industria de perfumes', 'indústria de perfumes', 'fabrica de perfumes', 'industria de maquiagem', 'indústria de maquiagem', 'industria de shampoo', 'industria de cremes', 'indústria de cremes', 'industria de hidratantes', 'indústria de hidratantes', 'industria de produtos de beleza', 'industria de protetor solar', 'industria de batom', 'indústria de batom', 'industria de esmaltes', 'indústria de esmaltes', 'industria de coloracao capilar', 'indústria de coloração capilar', 'industria de tintura', 'indústria de tintura', 'industria de cosmeticos naturais', 'industria de cosmeticos veganos', 'industria de cosmeticos profissionais', 'industria farmacosmetica', 'indústria farmacosmética', 'industria de saboes liquidos', 'industria de sabonetes', 'industria de desodorantes', 'industria de cremes faciais', 'industria de cosmeticos infantis', 'industria de cosmeticos masculinos', 'envasadora de cosmeticos', 'envase de cosmeticos'],
    'indústrias farmacêuticas': ['industria farmaceutica', 'indústria farmacêutica', 'laboratorio farmaceutico', 'laboratório farmacêutico', 'fabrica de medicamentos', 'fábrica de medicamentos', 'industria de medicamentos', 'indústria de medicamentos', 'fabricante de medicamentos', 'industria de remedios', 'indústria de remédios', 'laboratorio de remedios', 'industria farmoquimica', 'indústria farmoquímica', 'industria de genericos', 'indústria de genéricos', 'industria de similares', 'indústria de similares', 'industria de fitoterapicos', 'indústria de fitoterápicos', 'industria de manipulados', 'indústria de manipulados', 'industria veterinaria farmaceutica', 'industria de vacinas', 'industria de soros', 'industria de antibioticos', 'indústria de antibióticos', 'industria de injetaveis', 'industria de comprimidos', 'industria de capsulas', 'indústria de cápsulas', 'industria de xaropes', 'industria de pomadas', 'industria de cremes farmaceuticos', 'industria farma', 'farmaceutica industrial', 'farmacêutica industrial', 'industria de principios ativos', 'indústria de princípios ativos', 'industria de cosmeticos farmaceuticos', 'farma industria', 'laboratorio de medicamentos', 'lab farmaceutico', 'medicamentos industria'],
    'indústrias de bebidas': ['industria de bebidas', 'indústria de bebidas', 'fabrica de bebidas', 'fábrica de bebidas', 'engarrafadora', 'envasadora', 'envase de bebidas', 'industria de refrigerantes', 'fabrica de refrigerantes', 'industria de sucos', 'fabrica de sucos', 'industria de cervejas', 'fabrica de cervejas', 'cervejaria industrial', 'industria de aguas', 'indústria de águas', 'fabrica de agua mineral', 'industria de bebidas alcoolicas', 'indústria de bebidas alcoólicas', 'destilaria', 'licoreira', 'licoreria', 'fabricante de bebidas', 'industria vinicola', 'indústria vinícola', 'vinicola industrial', 'vinícola industrial', 'industria de bebidas energeticas', 'fabrica de energetico', 'industria de bebidas isotonicas', 'industria de cha gelado', 'industria de chá gelado', 'industria de bebidas lacteas', 'indústria de bebidas lácteas'],
    'indústrias de embalagens': ['industria de embalagens', 'indústria de embalagens', 'fabrica de embalagens', 'fábrica de embalagens', 'embalagens', 'fabricante de embalagens', 'industria de embalagens plasticas', 'indústria de embalagens plásticas', 'industria de embalagens de papel', 'industria de embalagens de papelao', 'indústria de embalagens de papelão', 'industria de embalagens de vidro', 'industria de embalagens metalicas', 'indústria de embalagens metálicas', 'industria de embalagens flexiveis', 'indústria de embalagens flexíveis', 'industria de embalagens rigidas', 'indústria de embalagens rígidas', 'industria de embalagens descartaveis', 'industria de embalagens para alimentos', 'industria de embalagens cosmeticas', 'industria de embalagens farmaceuticas', 'industria de embalagens industriais', 'industria de embalagens corporativas', 'industria de embalagens personalizadas', 'industria de embalagens promocionais', 'industria de embalagens biodegradaveis', 'industria de embalagens recicladas', 'industria de embalagens a vacuo', 'indústria de embalagens a vácuo', 'industria de pet embalagem', 'industria de saches', 'indústria de sachês', 'industria de potes plasticos', 'industria de garrafas plasticas', 'industria de bisnagas', 'industria de tubos para embalagem', 'industria de tampas plasticas', 'industria de rotulos', 'indústria de rótulos'],
    'indústrias de móveis': ['industria de moveis', 'indústria de móveis', 'fabrica de moveis', 'fábrica de móveis', 'moveis', 'móveis', 'marcenaria industrial', 'fabricante de moveis', 'fabricante de móveis', 'industria de moveis planejados', 'fabrica de moveis planejados', 'fábrica de móveis planejados', 'industria de moveis sob medida', 'industria de moveis residenciais', 'industria de moveis corporativos', 'indústria de móveis corporativos', 'industria de moveis para escritorio', 'industria de móveis para escritório', 'industria de moveis hospitalares', 'industria de moveis escolares', 'industria de cadeiras', 'indústria de cadeiras', 'industria de mesas', 'industria de armarios', 'indústria de armários', 'industria de guarda-roupas', 'indústria de guarda-roupas', 'industria de cozinhas planejadas', 'industria de moveis em mdf', 'industria de móveis em mdf', 'industria de moveis em madeira macica', 'industria de moveis em mdp', 'industria de moveis tubulares', 'industria de estantes', 'industria de moveis para hotel', 'industria de moveis institucionais', 'industria de moveis modulados', 'industria de moveis para banheiro', 'industria de moveis para sala'],
    'fábricas de móveis': ['fabricas de moveis', 'fábricas de móveis', 'fabrica de moveis', 'fábrica de móveis', 'fabrica de movel', 'fábrica de móveis', 'fabrica de movel', 'fabricacao de moveis', 'fabricação de móveis', 'fabricante de moveis', 'fabricante de móveis', 'industria de moveis', 'indústria de móveis', 'industria moveleira', 'indústria moveleira', 'moveleira', 'moveleiro', 'polo moveleiro', 'fabrica de moveis planejados', 'fábrica de móveis planejados', 'fabrica de moveis sob medida', 'fabrica de moveis em mdf', 'fabrica de moveis em mdp', 'fabrica de moveis de madeira', 'fabrica de moveis de madeira macica', 'fabrica de moveis tubulares', 'fabrica de moveis estofados', 'fabrica de moveis para escritorio', 'fabrica de moveis para cozinha', 'fabrica de cadeiras', 'fabrica de mesas', 'fabrica de armarios', 'fabrica de guarda-roupas', 'fabrica de estantes', 'fabrica de sofas', 'fabrica de poltronas', 'marcenaria industrial', 'industria moveis sob medida'],
    'indústrias de tintas': ['industria de tintas', 'indústria de tintas', 'fabrica de tintas', 'fábrica de tintas', 'tintas industriais', 'fabricante de tintas', 'industria de vernizes', 'indústria de vernizes', 'fabrica de vernizes', 'industria de solventes', 'indústria de solventes', 'tinta imobiliaria', 'tinta imobiliária', 'tinta automotiva', 'tinta industrial', 'tinta epoxi', 'tinta epóxi', 'tinta acrilica', 'tinta acrílica', 'tinta latex', 'tinta látex', 'tinta a oleo', 'tinta a óleo', 'tinta poliuretanica', 'tinta poliuretânica', 'fabricante de pigmentos', 'industria de pigmentos', 'indústria de pigmentos', 'fabrica de resinas', 'industria de resinas', 'indústria de resinas', 'massa corrida fabrica', 'industria de selador', 'tinta para piso industrial', 'tinta anti-corrosiva', 'tinta hidrorrepelente', 'industria quimica de tintas', 'tintas industriais fabrica', 'vernizes e tintas fabrica', 'tinta imobiliaria fabrica'],
    'indústrias de produtos de limpeza': ['industria de limpeza', 'indústria de limpeza', 'fabrica de limpeza', 'fábrica de limpeza', 'fabrica de detergente', 'industria de produtos de limpeza', 'indústria de produtos de limpeza', 'fabricante de produtos de limpeza', 'industria de saneantes', 'indústria de saneantes', 'industria de desinfetantes', 'indústria de desinfetantes', 'fabrica de desinfetante', 'industria de agua sanitaria', 'indústria de água sanitária', 'fabrica de agua sanitaria', 'industria de sabao em po', 'indústria de sabão em pó', 'fabrica de sabao em po', 'industria de sabao liquido', 'fabrica de sabao liquido', 'industria de amaciante', 'indústria de amaciante', 'fabrica de amaciante', 'industria de limpa vidros', 'industria de multiuso', 'indústria de multiuso', 'industria de produtos de higiene', 'industria de alcool', 'indústria de álcool', 'fabrica de alcool em gel', 'industria de removedor', 'indústria de removedor', 'industria de cera para piso', 'industria de produtos institucionais de limpeza', 'industria de cloro', 'fabricante de detergente industrial', 'industria de produtos de limpeza profissional', 'fabrica de sabao', 'saneantes fabrica'],
    'indústrias gráficas': ['industria grafica', 'indústria gráfica', 'industrias graficas', 'indústrias gráficas', 'grafica industrial', 'gráfica industrial', 'impressao offset', 'impressão offset', 'grafica offset', 'gráfica offset', 'parque grafico', 'parque gráfico', 'producao grafica industrial', 'produção gráfica industrial', 'industria de impressao', 'indústria de impressão', 'fabrica grafica', 'fábrica gráfica', 'grafica de grande porte', 'gráfica de grande porte', 'rotativa offset', 'impressao rotativa', 'impressão rotativa', 'industria de embalagens graficas', 'indústria de embalagens gráficas', 'industria editorial', 'indústria editorial', 'fabrica de revistas', 'fábrica de revistas', 'fabrica de livros', 'fábrica de livros', 'rotogravura', 'flexografia', 'flexografica', 'flexográfica', 'industria flexografica', 'indústria flexográfica', 'producao em massa grafica', 'produção em massa gráfica'],
    'indústrias de calçados': ['industria de calcados', 'indústria de calçados', 'fabrica de calcados', 'fábrica de calçados', 'fabrica de sapatos', 'fábrica de sapatos', 'calçados', 'industria de sapatos', 'indústria de sapatos', 'fabricante de calcados', 'fabricante de calçados', 'industria de tenis', 'indústria de tênis', 'fabrica de tenis', 'industria de sandalias', 'indústria de sandálias', 'fabrica de sandalias', 'industria de chinelos', 'fabrica de chinelos', 'industria de botas', 'indústria de botas', 'industria de calcados femininos', 'industria de calcados masculinos', 'industria de calcados infantis', 'industria de calcados de seguranca', 'indústria de calçados de segurança', 'industria de epi calcados', 'industria de solas', 'indústria de solas', 'fabrica de solados', 'industria de palmilhas', 'indústria de palmilhas', 'industria de couro para calcados', 'fabricante de tenis esportivos', 'industria de calcados esportivos', 'industria de calcados sociais', 'industria de saltos', 'industria de calcados ortopedicos', 'indústria de calçados ortopédicos', 'industria de calcados profissionais', 'industria de calcados em couro', 'calçadista', 'calcadista', 'industria coureiro-calcadista'],
    'indústrias de componentes eletrônicos': ['componentes eletronicos', 'componentes eletrônicos', 'fabrica de componentes eletronicos', 'fábrica de componentes eletrônicos', 'industria de componentes eletronicos', 'indústria de componentes eletrônicos', 'montagem de placas', 'montagem de placas eletronicas', 'montagem de placas eletrônicas', 'circuito impresso', 'circuitos impressos', 'pcb', 'pcba', 'pcb assembly', 'fabricante de pcb', 'fabricante de circuito impresso', 'industria de pcb', 'producao de placas eletronicas', 'produção de placas eletrônicas', 'smt assembly', 'industria smt', 'indústria smt', 'fabricacao eletronica', 'fabricação eletrônica', 'industria eletronica', 'indústria eletrônica', 'fabrica de placas eletronicas', 'fábrica de placas eletrônicas', 'industria de semicondutores', 'indústria de semicondutores', 'industria de capacitores', 'indústria de capacitores', 'industria de resistores', 'indústria de resistores', 'industria de componentes ativos', 'industria de componentes passivos', 'industria de microeletronica', 'indústria de microeletrônica', 'ems eletronica'],
    'indústrias de fios e cabos': ['industria de fios e cabos', 'indústria de fios e cabos', 'fabrica de fios', 'fábrica de fios', 'fabrica de cabos', 'fábrica de cabos', 'industria de fios eletricos', 'indústria de fios elétricos', 'industria de cabos eletricos', 'indústria de cabos elétricos', 'fabricante de fios', 'fabricante de cabos', 'industria de cabos de energia', 'industria de cabos de cobre', 'industria de cabos de aluminio', 'indústria de cabos de alumínio', 'industria de fios de cobre', 'industria de cabos coaxiais', 'industria de cabos opticos', 'indústria de cabos ópticos', 'industria de cabos blindados', 'industria de cabos automotivos', 'industria de cabos solares', 'fabrica de extensoes', 'fabrica de cordoes eletricos', 'industria de fios esmaltados', 'industria de cabos de telecomunicacao', 'indústria de cabos de telecomunicação', 'industria de cabos de fibra optica', 'industria de cabos de baixa tensao', 'indústria de cabos de baixa tensão', 'industria de cabos de alta tensao', 'industria de cabeamento estruturado'],
    'indústrias de plásticos': ['industria de plasticos', 'indústria de plásticos', 'plasticos', 'plásticos', 'injecao plastica', 'injeção plástica', 'sopro plastico', 'sopro plástico', 'extrusao plastica', 'extrusão plástica', 'fabrica de plasticos', 'fábrica de plásticos', 'fabricante de plasticos', 'industria de polimeros', 'indústria de polímeros', 'industria de pet', 'indústria de pet', 'fabrica de embalagens plasticas', 'fábrica de embalagens plásticas', 'industria de polietileno', 'industria de polipropileno', 'industria de pvc', 'indústria de pvc', 'industria de polimeros plasticos', 'rotomoldagem', 'termoformagem', 'industria de plasticos tecnicos', 'industria de pecas plasticas', 'industria de peças plásticas', 'industria de plastico industrial', 'recicladora de plastico', 'industria de filme plastico', 'industria de chapas plasticas', 'industria de tubos plasticos', 'industria de utilidades plasticas', 'fabrica de baldes', 'fabrica de garrafas pet'],
    'indústrias químicas': ['industria quimica', 'indústria química', 'quimica', 'química', 'produtos quimicos', 'produtos químicos', 'fabrica de produtos quimicos', 'fábrica de produtos químicos', 'industria petroquimica', 'indústria petroquímica', 'fabricante de quimicos', 'fabricante de químicos', 'industria de solventes', 'indústria de solventes', 'industria de resinas', 'indústria de resinas', 'industria de polimeros', 'indústria de polímeros', 'industria de aditivos', 'indústria de aditivos', 'industria de fertilizantes', 'industria de defensivos', 'industria de tintas e quimicos', 'industria de saneantes', 'indústria de saneantes', 'industria de cosmeticos quimicos', 'industria de detergentes', 'industria de produtos para limpeza', 'industria de catalisadores', 'industria de pigmentos', 'industria de oleos quimicos', 'indústria de óleos químicos', 'industria de gases', 'indústria de gases', 'industria de plasticos quimicos', 'industria de adesivos', 'industria de selantes', 'industria farmoquimica', 'indústria farmoquímica'],
    'indústrias de papel e celulose': ['industria de papel', 'indústria de papel', 'industria de celulose', 'indústria de celulose', 'industria de papel e celulose', 'indústria de papel e celulose', 'industrias de papel e celulose', 'indústrias de papel e celulose', 'celulose', 'fabrica de papel', 'fábrica de papel', 'fabrica de celulose', 'fábrica de celulose', 'producao de papel', 'produção de papel', 'producao de celulose', 'produção de celulose', 'industria papeleira', 'indústria papeleira', 'fabricante de papel', 'fabricante de celulose', 'beneficiamento de papel', 'industria de papelao', 'indústria de papelão', 'fabrica de papelao', 'fábrica de papelão', 'industria de papel kraft', 'indústria de papel kraft', 'industria de papel cartao', 'indústria de papel cartão', 'industria de tissue', 'indústria de tissue', 'industria de papel higienico', 'indústria de papel higiênico', 'fabrica de papel higienico', 'fábrica de papel higiênico', 'industria de fibras de celulose', 'industria de pasta de celulose'],
    'indústrias de borracha': ['industria de borracha', 'indústria de borracha', 'fabrica de borracha', 'fábrica de borracha', 'borracha', 'vulcanizacao', 'vulcanização', 'industria de artefatos de borracha', 'indústria de artefatos de borracha', 'fabricante de borracha', 'industria de pneus', 'indústria de pneus', 'recauchutagem industrial', 'industria de mangueiras', 'industria de mangueiras de borracha', 'industria de vedacao', 'indústria de vedação', 'industria de juntas de borracha', 'industria de pecas de borracha', 'indústria de peças de borracha', 'industria de borracha automotiva', 'industria de borracha industrial', 'industria de tapetes de borracha', 'industria de pisos de borracha', 'industria de borracha sintetica', 'indústria de borracha sintética', 'industria de borracha natural', 'industria de elastomeros', 'indústria de elastômeros', 'industria de retentores', 'indústria de retentores', 'industria de baixo tubular', 'industria de borracha tecnica', 'indústria de borracha técnica', 'fabrica de borrachas para industria', 'industria de coxins', 'industria de buchas de borracha', 'industria de oring'],
    'indústrias de vidro': ['industria de vidro', 'indústria de vidro', 'industrias de vidro', 'indústrias de vidro', 'fabrica de vidro', 'fábrica de vidro', 'fabrica de vidros', 'fábrica de vidros', 'industria vidreira', 'indústria vidreira', 'producao de vidros', 'produção de vidros', 'fabricante de vidro', 'fabricante de vidros', 'industria de cristal', 'indústria de cristal', 'cristaleria industrial', 'industria de vidro plano', 'indústria de vidro plano', 'industria de vidro temperado', 'indústria de vidro temperado', 'industria de vidro laminado', 'indústria de vidro laminado', 'industria de embalagem de vidro', 'indústria de embalagem de vidro', 'fabrica de garrafas de vidro', 'fábrica de garrafas de vidro', 'fabrica de potes de vidro', 'fábrica de potes de vidro', 'industria de vidro automotivo', 'indústria de vidro automotivo', 'industria de espelhos', 'indústria de espelhos', 'industria de vidro float', 'indústria de vidro float', 'beneficiamento de vidros', 'fabrica de cristais', 'fábrica de cristais'],
    'indústrias de cerâmica': ['industria de ceramica', 'indústria de cerâmica', 'fabrica de ceramica', 'fábrica de cerâmica', 'ceramica', 'cerâmica', 'porcelana', 'industria de porcelana', 'indústria de porcelana', 'fabricante de ceramica', 'industria de revestimentos ceramicos', 'indústria de revestimentos cerâmicos', 'industria de pisos ceramicos', 'industria de azulejos', 'indústria de azulejos', 'fabrica de telhas ceramicas', 'fábrica de telhas cerâmicas', 'industria de tijolos ceramicos', 'industria de blocos ceramicos', 'indústria de blocos cerâmicos', 'olaria', 'olaria industrial', 'industria de louca sanitaria', 'indústria de louça sanitária', 'fabrica de louca', 'industria de louca de mesa', 'industria de utensilios ceramicos', 'industria de ceramica artistica', 'industria de porcelanato', 'indústria de porcelanato', 'fabrica de pisos', 'industria de telhas', 'industria de manilhas', 'industria de ceramica vermelha', 'indústria de cerâmica vermelha', 'industria de ceramica branca', 'industria de ceramica industrial', 'industria de ceramica tecnica', 'industria de refratarios', 'indústria de refratários'],
    'indústrias de fertilizantes': ['industria de fertilizantes', 'indústria de fertilizantes', 'industrias de fertilizantes', 'indústrias de fertilizantes', 'fabrica de fertilizantes', 'fábrica de fertilizantes', 'fabricante de fertilizantes', 'producao de fertilizantes', 'produção de fertilizantes', 'industria de adubos', 'indústria de adubos', 'fabrica de adubos', 'fábrica de adubos', 'fertilizantes minerais', 'fertilizantes organicos', 'fertilizantes orgânicos', 'fertilizantes nitrogenados', 'fertilizantes fosfatados', 'fertilizantes potassicos', 'fertilizantes potássicos', 'fertilizantes npk', 'industria de npk', 'misturadora de fertilizantes', 'industria fertilizante agricola', 'indústria fertilizante agrícola', 'industria de corretivos', 'indústria de corretivos', 'industria de calcario agricola', 'indústria de calcário agrícola', 'producao de adubo organico', 'industria de fertilizantes especiais', 'industria de fertilizantes foliares', 'industria de inoculantes', 'industria de bioestimulantes'],
    'indústrias de papel higiênico': toiletPaperIndustryTerms,
    'industrias de papel higienico': toiletPaperIndustryTerms,
    'fornecedores e distribuidores de papel higiênico': toiletPaperSupplierTerms,
    'fornecedores e distribuidores de papel higienico': toiletPaperSupplierTerms,
    'indústrias de papel higiênico e descartáveis': ['industria de papel higienico', 'indústria de papel higiênico', 'fabrica de papel higienico', 'fábrica de papel higiênico', 'papel higienico', 'papel higiênico', 'industria de descartaveis', 'indústria de descartáveis', 'fabrica de descartaveis', 'fábrica de descartáveis', 'fabricante de papel higienico', 'fabricante de descartaveis', 'industria de guardanapos', 'fabrica de guardanapos', 'industria de papel toalha', 'indústria de papel toalha', 'fabrica de papel toalha', 'industria de lencos de papel', 'indústria de lenços de papel', 'industria de fraldas', 'indústria de fraldas', 'fabrica de fraldas', 'industria de absorventes', 'fabrica de absorventes', 'industria de copos descartaveis', 'indústria de copos descartáveis', 'industria de pratos descartaveis', 'industria de talheres descartaveis', 'industria de canudos descartaveis', 'industria de copos plasticos descartaveis', 'industria de embalagens descartaveis food service', 'industria de papel interfolha', 'industria de bobinas de papel toalha', 'industria de papel toalha institucional', 'industria de papel higienico institucional', 'industria tissue', 'indústria tissue', 'industria de papel sulfite', 'industria de papel kraft', 'fabrica de toucas descartaveis', 'fabrica de luvas descartaveis', 'industria de protetores descartaveis', 'industria de mascaras descartaveis', 'indústria de máscaras descartáveis'],
    'indústrias de mineração': ['industria de mineracao', 'indústria de mineração', 'mineradora', 'mineradoras', 'empresa de mineracao', 'empresa de mineração', 'exploracao mineral', 'exploração mineral', 'extracao mineral', 'extração mineral', 'mineracao de ferro', 'mineração de ferro', 'mineracao de ouro', 'mineração de ouro', 'mineracao de cobre', 'mineracao de bauxita', 'mineracao de niobio', 'mineração de nióbio', 'mineracao de manganes', 'mineração de manganês', 'mineracao de zinco', 'mineracao de niquel', 'mineracao de prata', 'mineracao de calcario', 'mineração de calcário', 'mineracao de cromo', 'beneficiamento mineral', 'industria mineral', 'indústria mineral', 'industria extrativa mineral', 'indústria extrativa mineral', 'garimpo', 'pedreira', 'pedreiras', 'britador', 'britadores', 'britagem', 'industria de britagem', 'indústria de britagem', 'industria de areia', 'indústria de areia', 'extracao de areia', 'extracao de cascalho', 'industria de minerios', 'indústria de minérios', 'beneficiadora de minerios', 'industria de processamento mineral', 'industria de pelotizacao', 'pelotizacao de ferro', 'industria de fundicao mineral', 'lavra mineral', 'planta de beneficiamento mineral', 'industria de granitos e pedras', 'industria de calcario', 'indústria de calcário', 'mineradora de carvão'],
    'indústrias sucroalcooleiras': ['industria sucroalcooleira', 'indústria sucroalcooleira', 'industrias sucroalcooleiras', 'indústrias sucroalcooleiras', 'usina de acucar', 'usina de açúcar', 'usina sucroalcooleira', 'usinas sucroalcooleiras', 'usina de etanol', 'usina de alcool', 'usina de álcool', 'industria de etanol', 'indústria de etanol', 'industria de acucar', 'indústria de açúcar', 'industria de cana', 'indústria de cana', 'agroindustria sucroalcooleira', 'agroindústria sucroalcooleira', 'industria sucroenergetica', 'indústria sucroenergética', 'usina de bioetanol', 'usina de cogeracao', 'usina de cogeração', 'industria de melaco', 'industria de melaço', 'industria de bagaco de cana', 'indústria de bagaço de cana', 'destilaria de etanol', 'destilaria de alcool', 'destilaria de álcool', 'industria canavieira', 'indústria canavieira', 'beneficiamento de cana', 'industria de derivados da cana', 'industria de leveduras', 'industria de vinhaca', 'indústria de vinhaça', 'usina cogeradora', 'industria de biomassa de cana', 'complexo sucroalcooleiro', 'grupo sucroalcooleiro', 'industria sucro-alcooleira', 'industria de acucar refinado', 'industria de acucar cristal', 'industria de acucar mascavo industrial', 'industria de acucar demerara', 'industria de etanol hidratado', 'industria de etanol anidro'],
    'indústrias têxteis': ['industria textil', 'indústria têxtil', 'textil', 'têxtil', 'tecelagem', 'fiacao', 'fiação', 'industria de tecidos', 'indústria de tecidos', 'fabrica de tecidos', 'fábrica de tecidos', 'fabricante de tecidos', 'industria de malhas', 'indústria de malhas', 'malharia industrial', 'industria de fios texteis', 'indústria de fios têxteis', 'fiacao textil', 'industria de algodao', 'indústria de algodão', 'beneficiamento de algodao', 'industria de poliester', 'indústria de poliéster', 'industria de viscose', 'industria de la', 'indústria de lã', 'industria de seda', 'indústria de seda', 'industria de jeans', 'fabrica de jeans', 'industria de denim', 'industria de tecido plano', 'industria de tecido tubular', 'industria de aviamentos', 'industria de linhas', 'industria de tecidos tecnicos', 'indústria de tecidos técnicos', 'industria de feltro', 'industria de tecidos nao tecidos', 'industria de tnt', 'industria de tecidos para confeccao', 'indústria de tecidos para confecção', 'industria de tecelagem plana', 'industria de tecelagem circular', 'industria de estamparia textil', 'industria de tinturaria', 'beneficiamento textil', 'beneficiamento têxtil'],
    'indústrias de eletrônica': ['industria de eletronica', 'indústria de eletrônica', 'eletronicos', 'eletrônicos', 'componentes eletronicos', 'componentes eletrônicos', 'fabrica de eletronicos', 'fábrica de eletrônicos', 'industria de eletronicos', 'fabricante de eletronicos', 'fabricante de eletrônicos', 'industria de placas de circuito', 'indústria de placas de circuito', 'pcb', 'pcba', 'industria de smartphones', 'indústria de smartphones', 'industria de tv', 'indústria de tv', 'industria de aparelhos eletronicos', 'industria de eletronica de consumo', 'indústria de eletrônica de consumo', 'industria de eletronica industrial', 'industria de microeletronica', 'indústria de microeletrônica', 'industria de semicondutores', 'indústria de semicondutores', 'industria de iluminacao led', 'indústria de iluminação led', 'industria de placas eletronicas', 'fabrica de placas', 'industria de produtos de informatica', 'indústria de produtos de informática', 'industria de telecom', 'industria de equipamentos eletronicos', 'industria de eletronica embarcada', 'industria de eletronica automotiva', 'industria de eletronica medica', 'industria de eletronica industrial pesada', 'industria de gadgets', 'indústria de gadgets'],
    'indústrias automotivas': ['industria automotiva', 'indústria automotiva', 'autopecas', 'autopeças', 'automoveis', 'automóveis', 'fabrica de autopecas', 'fábrica de autopeças', 'montadora', 'montadoras', 'industria de veiculos', 'indústria de veículos', 'fabricante de carros', 'industria de pecas automotivas', 'indústria de peças automotivas', 'industria de motos', 'indústria de motos', 'industria de caminhoes', 'indústria de caminhões', 'industria de onibus', 'indústria de ônibus', 'autopeca industrial', 'industria de retrovisores', 'industria de bancos automotivos', 'industria de pneus', 'indústria de pneus', 'industria de baterias automotivas', 'industria de freios', 'indústria de freios', 'industria de suspensao', 'indústria de suspensão', 'industria de motores', 'indústria de motores', 'industria de transmissao', 'indústria de transmissão', 'industria de chassis', 'industria de tapetes automotivos', 'industria de plasticos automotivos', 'industria de vidros automotivos', 'indústria de vidros automotivos', 'autoindustria', 'autoindústria', 'industria de implementos rodoviarios'],
    'indústrias de automação': ['industria de automacao', 'indústria de automação', 'automacao industrial', 'automação industrial', 'automacao', 'automação', 'fabricante de automacao', 'fabricante de automação', 'sistemas de automacao', 'sistemas de automação', 'automacao de processos', 'automação de processos', 'automacao predial', 'automação predial', 'integrador de automacao', 'integrador de automação', 'clp programacao', 'clp programação', 'paineis de automacao', 'painéis de automação', 'plc industrial', 'scada', 'iiot', 'industria 4.0', 'indústria 4.0', 'robotica industrial', 'robótica industrial', 'sensores industriais', 'inversores de frequencia', 'inversores de frequência', 'controladores logicos', 'soft starter', 'instrumentacao industrial', 'instrumentação industrial'],
    'indústrias de iluminação e led': ['industria de iluminacao', 'indústria de iluminação', 'led', 'luminarias', 'luminárias', 'iluminacao', 'iluminação', 'fabrica de luminarias', 'fábrica de luminárias', 'industria de led', 'indústria de led', 'fabricante de led', 'iluminacao led', 'iluminação led', 'lampadas led', 'lâmpadas led', 'luminarias led', 'luminárias led', 'iluminacao industrial', 'iluminação industrial', 'iluminacao publica', 'iluminação pública', 'iluminacao decorativa', 'iluminação decorativa', 'iluminacao comercial', 'iluminação comercial', 'spots led', 'paineis led', 'painéis led', 'fitas led', 'refletores led', 'postes de iluminacao', 'postes de iluminação', 'iluminacao automotiva led', 'plafons led', 'arandelas led'],
    'indústrias mecânicas': ['industria mecanica', 'indústria mecânica', 'mecanica industrial', 'mecânica industrial', 'usinagem', 'fabrica mecanica', 'fábrica mecânica', 'metalmecanica', 'metalmecânica', 'industria metalmecanica', 'indústria metalmecânica', 'usinagem de precisao', 'usinagem de precisão', 'fabricacao mecanica', 'fabricação mecânica', 'pecas mecanicas', 'peças mecânicas', 'componentes mecanicos', 'componentes mecânicos', 'caldeiraria mecanica', 'usinagem cnc', 'torno mecanico industrial', 'torno mecânico industrial', 'fresagem industrial', 'solda industrial', 'manutencao mecanica industrial', 'manutenção mecânica industrial', 'projetos mecanicos', 'projetos mecânicos', 'engenharia mecanica industrial', 'mecanica de precisao', 'mecânica de precisão'],
    'indústrias que montam ou reformam painéis': ['industria de paineis', 'indústria de painéis', 'industria de paineis eletricos', 'indústria de painéis elétricos', 'montagem de paineis', 'montagem de painéis', 'reforma de paineis', 'reforma de painéis', 'painel eletrico industrial', 'painel elétrico industrial', 'industria de quadros eletricos', 'indústria de quadros elétricos', 'quadro eletrico', 'quadro de comando', 'industria de quadros de comando', 'painel de comando', 'industria de paineis de comando', 'painel de automacao', 'painel de automação', 'industria de paineis de automacao', 'painel ccm', 'centro de controle de motores', 'industria de ccm', 'painel de distribuicao', 'painel de distribuição', 'industria de paineis de distribuicao', 'industria de paineis solares', 'painel solar', 'industria de inversores', 'industria de cabines primarias', 'cabine primaria', 'cubiculos blindados', 'industria de cubiculos', 'painel de baixa tensao', 'painel de média tensão', 'painel de media tensao', 'painel de alta tensao', 'painel de proteção', 'industria de paineis de protecao', 'industria de subestacoes', 'subestacao eletrica', 'subestação elétrica', 'industria de skids eletricos', 'industria eletromecanica', 'indústria eletromecânica', 'retrofit de paineis', 'retrofit eletrico', 'modernizacao de paineis'],
    'fabricantes de máquinas e equipamentos': ['fabrica de maquinas', 'fábrica de máquinas', 'equipamentos industriais', 'maquinas industriais', 'máquinas industriais', 'fabricante de equipamentos', 'industria de maquinas', 'indústria de máquinas', 'maquinario industrial', 'maquinário industrial', 'equipamentos pesados', 'linha de producao', 'linha de produção', 'automacao de maquinas', 'equipamentos de processo', 'maquinas especiais', 'máquinas especiais', 'metalmecanica', 'metalmecânica', 'projetos de maquinas', 'equipamentos sob medida', 'maquinas para industria', 'máquinas para indústria', 'equipamentos agroindustriais', 'equipamentos de envase', 'transportadores industriais', 'esteiras industriais', 'caldeiras', 'maquinas e implementos'],
    'fábricas de embalagens': ['fabrica de embalagens', 'fábrica de embalagens', 'industria de embalagens', 'indústria de embalagens', 'embalagens fabrica', 'fabricante de embalagens', 'fabricacao de embalagens', 'fabricação de embalagens', 'embalagens plasticas fabrica', 'embalagens plásticas fábrica', 'embalagens de papelao fabrica', 'embalagens de papelão fábrica', 'fabrica de caixas de papelao', 'fábrica de caixas de papelão', 'fabrica de sacolas plasticas', 'fábrica de sacolas plásticas', 'fabrica de potes plasticos', 'fabrica de potes plásticos', 'fabrica de garrafas pet', 'fabrica de embalagens flexiveis', 'fabrica de embalagens flexíveis', 'fabrica de embalagens rigidas', 'fabrica de embalagens rígidas', 'fabrica de embalagens para alimentos', 'fabrica de embalagens cosmeticas', 'fabrica de embalagens cosméticas', 'fabrica de embalagens farmaceuticas', 'fabrica de embalagens farmacêuticas', 'fabrica de blister', 'fabrica de blisters', 'fabrica de tampas plasticas', 'fabrica de tampas plásticas', 'fabrica de bisnagas', 'fabrica de potes de vidro', 'fabrica de embalagens metalicas', 'fabrica de embalagens metálicas', 'fabrica de embalagens biodegradaveis', 'fabrica de embalagens biodegradáveis', 'industria embalagem plastica', 'indústria embalagem plástica'],
    'abatedouros e frigoríficos': ['abatedouro', 'frigorifico', 'frigorífico', 'matadouro', 'abate', 'abate de animais', 'frigorifico industrial', 'frigorífico industrial', 'abatedouro de bovinos', 'abatedouro de suinos', 'abatedouro de aves', 'frigorifico de aves', 'frigorifico de bovinos', 'abatedouro de frango', 'avicola', 'avícola', 'matadouro frigorifico', 'sif', 'inspecao federal', 'inspeção federal', 'industria frigorifica', 'indústria frigorífica', 'carnes e derivados', 'processamento de carnes', 'desossa', 'sala de cortes', 'graxaria', 'agroindustria de carnes', 'agroindústria de carnes', 'frigorifico atacadista'],
    'abatedouros de aves': ['abatedouro de aves', 'frigorifico de aves', 'frigorífico de aves', 'abatedouro de frango', 'abatedouro de frangos', 'frigorifico de frangos', 'frigorífico de frangos', 'avicola', 'avícola', 'industria avicola', 'indústria avícola', 'abate de aves', 'abate de frangos', 'matadouro de aves', 'matadouro de frangos', 'frigorifico avicola', 'frigorífico avícola', 'agroindustria avicola', 'agroindústria avícola', 'sif aves', 'industria de carne de frango', 'indústria de carne de frango', 'frigorifico de peru', 'frigorífico de peru', 'abatedouro de peru', 'frigorifico de patos', 'abatedouro de patos', 'industria de aves', 'industria de frango congelado', 'industria de frango resfriado', 'industria de cortes de frango', 'industria de hamburguer de frango', 'indústria de hambúrguer de frango', 'industria de salsicha de frango', 'industria de embutidos de frango', 'industria de file de frango', 'industria de coxinha da asa', 'industria de sobrecoxa', 'industria de peito de frango', 'industria de coxa e sobrecoxa', 'industria de empanados de frango', 'industria de nuggets', 'industria de aves caipiras', 'industria de aves organicas', 'indústria de aves orgânicas', 'frigorifico exportador de aves', 'frigorifico de aves com sif'],
    'abatedouros de bovinos': ['abatedouro de bovinos', 'frigorifico de bovinos', 'frigorífico de bovinos', 'abatedouro de gado', 'frigorifico de gado', 'frigorífico de gado', 'abate de bovinos', 'abate de gado', 'matadouro de bovinos', 'matadouro de gado', 'industria de carne bovina', 'indústria de carne bovina', 'frigorifico bovino', 'frigorífico bovino', 'agroindustria bovina', 'agroindústria bovina', 'sif bovinos', 'sif bovinos com inspecao', 'frigorifico com sif', 'industria de boi', 'indústria de boi', 'industria frigorifica de bovinos', 'desossa de bovinos', 'sala de cortes bovinos', 'industria de couro bovino', 'graxaria bovina', 'industria de carnes nobres', 'industria de hamburguer bovino', 'indústria de hambúrguer bovino', 'industria de carne em po', 'indústria de carne em pó', 'industria de carne maturada', 'industria de carne resfriada', 'industria de carne congelada', 'frigorifico de carne resfriada', 'industria de boi confinado', 'industria de novilho', 'industria de vitelo', 'industria de carne premium', 'industria de cortes especiais bovino', 'frigorifico exportador'],
    'abatedouros de suínos': ['abatedouro de suinos', 'abatedouro de suínos', 'frigorifico de suinos', 'frigorífico de suínos', 'abatedouro de porco', 'abatedouro de porcos', 'frigorifico de porcos', 'frigorífico de porcos', 'industria suinocultora', 'indústria suinocultora', 'frigorifico suino', 'frigorífico suíno', 'abatedouro suino', 'abatedouro suíno', 'agroindustria suinocultora', 'agroindústria suinocultura', 'frigorifico de carne suina', 'frigorífico de carne suína', 'abate de suinos', 'abate de suínos', 'industria de carne suina', 'indústria de carne suína', 'sif suinos', 'sif suínos', 'frigorifico com sif', 'matadouro de suinos', 'matadouro de suínos', 'industria de embutidos suinos', 'industria de presunto', 'industria de bacon', 'industria de linguica', 'indústria de linguiça', 'industria de salsicha', 'industria de toucinho', 'industria de costela suina', 'industria de pernil', 'industria de paleta suina', 'frigorifico de carne de porco', 'industria de defumados suinos', 'industria de salame', 'agroindustria suinos'],
    'frigoríficos': ['frigorifico', 'frigorificos', 'abatedouro', 'abatedouros', 'matadouro', 'matadouros', 'frigorifico de bovinos', 'frigorifico de suinos', 'frigorifico de aves', 'frigorifico de ovinos', 'frigorifico de pescados', 'frigorifico industrial', 'frigorifico de carnes', 'industria frigorifica', 'industrias frigorificas', 'abate de bovinos', 'abate de suinos', 'abate de aves', 'processadora de carnes', 'processadora de aves', 'processadora de suinos', 'distribuidora frigorifica', 'distribuidora de carnes', 'desossa de bovinos', 'unidade de abate', 'planta frigorifica', 'frigorifico exportador', 'frigorifico boutique', 'camara fria de carnes', 'beneficiamento de carnes', 'central de distribuicao frigorifico', 'cooperativa frigorifica'],

    // ===== DISTRIBUIDORAS =====
    'distribuidoras de embalagens': ['distribuidora de embalagens', 'distribuidor de embalagens', 'embalagens', 'descartaveis', 'descartáveis', 'atacado de embalagens', 'fornecedor de embalagens', 'embalagens plasticas', 'embalagens plásticas', 'embalagens de papel', 'embalagens de papelao', 'embalagens de papelão', 'embalagens para alimentos', 'embalagens flexiveis', 'embalagens flexíveis', 'embalagens industriais', 'embalagens personalizadas', 'embalagens delivery', 'embalagens take away', 'embalagens biodegradaveis', 'embalagens biodegradáveis', 'embalagens ecologicas', 'embalagens ecológicas', 'sacolas plasticas', 'sacolas plásticas', 'sacos plasticos', 'caixas de papelao', 'caixas de papelão', 'fitas adesivas', 'plastico bolha', 'plástico bolha', 'embalagens hospitalares', 'distribuidores de embalagens', 'distribuidoras de embalagens'],
    'distribuidores de aço e ferro': ['distribuidora de aco', 'ferro e aco', 'deposito de ferro', 'metalon', 'vergalhao', 'distribuidora de aco e ferro', 'distribuidor de aco e ferro', 'distribuidores de aco e ferro', 'distribuidoras de aco e ferro', 'aco e ferro', 'aço e ferro', 'deposito de aco', 'depósito de aço', 'deposito de ferro e aco', 'siderurgica', 'ferro e aço', 'tubos e conexoes aco', 'comercio de ferro', 'comércio de ferro', 'chapa de aco', 'perfil metalico'],
    'distribuidoras de aço e ferro': ['distribuidora de aco', 'ferro e aco', 'deposito de ferro', 'metalon', 'vergalhao', 'distribuidora de aco e ferro', 'distribuidor de aco e ferro', 'distribuidores de aco e ferro', 'distribuidoras de aco e ferro', 'aco e ferro', 'aço e ferro', 'deposito de aco', 'depósito de aço', 'deposito de ferro e aco', 'siderurgica', 'ferro e aço', 'tubos e conexoes aco', 'comercio de ferro', 'comércio de ferro', 'chapa de aco', 'perfil metalico'],
    'distribuidores de food service': ['distribuidor de food service', 'distribuidora de food service', 'distribuidores de food service', 'food service distribuidor', 'distribuidor para restaurantes', 'distribuidor para padarias', 'distribuidor para bares', 'distribuidor para hoteis', 'distribuidor para hotéis', 'distribuidor para lanchonetes', 'atacado food service', 'atacadista de food service', 'distribuidor de alimentos para restaurantes', 'distribuidor de alimentos profissionais', 'distribuidor horeca', 'horeca', 'distribuidor de bebidas food service', 'distribuidor de descartaveis food service', 'distribuidor de descartáveis food service', 'distribuidor de produtos institucionais', 'distribuidor de embalagens food service', 'distribuidor de molhos food service', 'distribuidor de carnes food service', 'distribuidor de queijos food service', 'distribuidor de hortifruti food service', 'distribuidor de óleos food service', 'distribuidor de oleos food service', 'distribuidor de produtos congelados food service', 'distribuidor de pre-preparados', 'distribuidor de pré-preparados', 'distribuidor de paneficacao food service', 'distribuidor de salgados', 'distribuidor de produtos de cozinha', 'distribuidor de utensilios food service', 'centro de distribuicao food service', 'centro de distribuição food service', 'distribuidor multiproduto food service', 'distribuidor para coffee shop', 'distribuidor para fast food', 'atacarejo food service', 'distribuidoras de food service'],
    'distribuidores de alimentos': ['distribuidora de alimentos', 'distribuidor de alimentos', 'distribuidoras de alimentos', 'atacado de alimentos', 'atacadista de alimentos', 'distribuidor food service', 'distribuidor de food service', 'distribuidor de produtos alimenticios', 'distribuidor de produtos alimentícios', 'distribuidor de cesta basica', 'distribuidor de cesta básica', 'distribuidor de mercearia', 'distribuidor de bebidas e alimentos', 'distribuidor de congelados', 'distribuidor de carnes', 'distribuidor de laticinios', 'distribuidor de laticínios', 'distribuidor de hortifruti', 'distribuidor de hortifrúti', 'distribuidor de doces', 'distribuidor de matinais', 'distribuidor de cereais', 'distribuidor de oleos', 'distribuidor de óleos', 'distribuidor de massas', 'distribuidor de molhos', 'distribuidor de descartaveis', 'distribuidor de descartáveis', 'atacado de food service', 'distribuidor de produtos secos', 'distribuidor de bebidas', 'depósito de alimentos atacado', 'centro de distribuicao de alimentos', 'centro de distribuição de alimentos', 'distribuidor de produtos para restaurante', 'distribuidor para padarias', 'distribuidor para supermercados', 'atacarejo', 'distribuidores de alimentos'],
    'distribuidores de bebidas': ['distribuidora de bebidas', 'deposito de bebidas', 'atacadista de bebidas', 'atacado de bebidas', 'deposito de bebidas atacado', 'depósito de bebidas atacado', 'atacadista de cerveja', 'distribuidor de cerveja', 'distribuidor de refrigerante', 'atacado de cerveja e refrigerante', 'deposito de cerveja e refri', 'distribuidora de drinks', 'distribuidor de bebidas', 'distribuidores de bebidas', 'distribuidoras de bebidas'],
    'distribuidores de frios': ['distribuidora de frios', 'distribuidor de frios', 'frios e laticinios', 'atacadista de frios', 'atacado de frios', 'frios e embutidos', 'distribuidora de embutidos', 'distribuidores de frios'],
    'distribuidoras de alimentos congelados': ['distribuidora de congelados', 'congelados atacado', 'atacadista de congelados', 'alimentos congelados', 'frigorifico', 'distribuidora de alimentos congelados', 'distribuidor de alimentos congelados', 'distribuidores de alimentos congelados', 'distribuidoras de alimentos congelados'],
    'distribuidoras de alimentos para food service': ['distribuidora de alimentos', 'food service', 'atacadista de alimentos', 'distribuidor food service', 'refeicao coletiva', 'atacadista food service', 'distribuidor para restaurantes', 'fornecedor para cozinha industrial', 'distribuidora de alimentos para food service', 'distribuidor de alimentos para food service', 'distribuidores de alimentos para food service', 'distribuidoras de alimentos para food service'],
    'distribuidoras de alimentos': ['distribuidora de alimentos', 'atacadista de alimentos', 'comercio atacadista de produtos alimenticios', 'generos alimenticios', 'atacadista alimenticio', 'atacadista alimentício', 'comercio atacadista alimentar', 'distribuidor de mantimentos', 'distribuidora de generos alimenticios', 'comercio atacadista de alimentos', 'atacado alimentar', 'distribuidor de alimentos', 'distribuidores de alimentos', 'distribuidoras de alimentos'],
    'distribuidoras de carnes': ['distribuidora de carnes', 'distribuidoras de carnes', 'distribuidor de carnes', 'distribuidores de carnes', 'atacado de carnes', 'atacadista de carnes', 'frigorifico distribuidor', 'frigorífico distribuidor', 'frigorifico atacadista', 'fornecedor de carnes', 'fornecedora de carnes', 'comercio atacadista de carnes', 'comércio atacadista de carnes', 'distribuidora de carne bovina', 'distribuidora de carne suina', 'distribuidora de carne suína', 'distribuidora de carne de porco', 'distribuidora de cortes nobres', 'distribuidora de carnes para restaurantes', 'distribuidora de carnes para acougues', 'distribuidora de carnes para açougues', 'distribuidora de carnes para churrascarias', 'distribuidora de carnes resfriadas', 'distribuidora de carnes congeladas', 'distribuidora de cortes especiais carnes', 'distribuidor de picanha', 'distribuidor de costela bovina', 'distribuidor de file mignon', 'distribuidor de filé mignon', 'distribuidor de carne moida', 'distribuidor de carne moída', 'distribuidor de hamburguer artesanal', 'fornecedor de carnes para food service', 'distribuidora de carnes a vacuo', 'distribuidora de carnes a vácuo', 'distribuidora de carnes premium', 'distribuidora de carnes nobres atacado', 'representante comercial carnes', 'logistica de carnes', 'logística de carnes'],
    'distribuidoras de congelados': ['distribuidora de congelados', 'congelados atacado', 'atacadista de congelados', 'atacado de congelados', 'fornecedor de congelados', 'congelados para restaurantes', 'distribuidor de congelados', 'distribuidores de congelados', 'distribuidoras de congelados'],
    'distribuidoras de sorvetes': ['distribuidora de sorvetes', 'sorvetes atacado', 'atacadista de sorvetes', 'atacado de sorvetes', 'fornecedor de sorvete', 'sorvetes para revenda', 'distribuidor de sorvetes', 'distribuidores de sorvetes', 'distribuidoras de sorvetes'],
    'distribuidoras de açaí': ['distribuidora de acai', 'acai atacado', 'atacadista de acai', 'fornecedor de acai', 'acai para revenda', 'polpa de acai atacado', 'distribuidora de açaí', 'distribuidor de acai', 'distribuidores de acai', 'distribuidoras de acai'],
    'distribuidoras de polpas de frutas': ['distribuidora de polpas', 'polpa de fruta', 'atacadista de polpas', 'polpas atacado', 'fornecedor de polpas', 'polpas para suco atacado', 'distribuidora de polpas de frutas', 'distribuidor de polpas de frutas', 'distribuidores de polpas de frutas', 'distribuidoras de polpas de frutas'],
    'distribuidoras de ovos': ['distribuidora de ovos', 'ovos atacado', 'granja distribuidora', 'atacadista de ovos', 'granja de ovos atacado', 'distribuidor de ovos de galinha', 'ovos para revenda', 'ovos de galinha atacado', 'ovos para padaria', 'ovos caipira atacado', 'distribuidores de ovos', 'distribuidoras de ovos'],
    'distribuidoras de queijos': ['distribuidora de queijos', 'distribuidoras de queijos', 'distribuidor de queijos', 'distribuidores de queijos', 'queijos atacado', 'atacadista de queijos', 'atacado de queijos', 'fornecedor de queijos', 'fornecedora de queijos', 'comercio atacadista de queijos', 'comércio atacadista de queijos', 'distribuidor de queijo mussarela', 'distribuidor de queijo muçarela', 'distribuidor de queijo prato', 'distribuidor de queijo minas', 'distribuidor de queijo coalho', 'distribuidor de queijo provolone', 'distribuidor de queijo parmesao', 'distribuidor de queijo parmesão', 'distribuidor de queijo gorgonzola', 'distribuidor de queijo gouda', 'distribuidor de queijo brie', 'distribuidor de queijo camembert', 'distribuidor de queijo manchego', 'distribuidor de requeijao distribuidora', 'distribuidor de requeijão distribuidora', 'distribuidora de queijos artesanais', 'distribuidora de queijos finos', 'distribuidora de queijos importados', 'distribuidora de queijos para pizzarias', 'distribuidora de queijos para restaurantes', 'distribuidora de queijos para padarias', 'fornecedor de queijos para food service', 'distribuidora de queijos atacado', 'distribuidora de queijos artesanais atacado', 'representante comercial queijos', 'distribuidora laticinios queijos', 'distribuidora de queijos especiais'],
    'distribuidoras de peixes': ['distribuidora de peixes', 'distribuidoras de peixes', 'distribuidor de peixes', 'distribuidores de peixes', 'peixe atacado', 'atacadista de peixes', 'atacado de peixes', 'distribuidora de pescado', 'distribuidor de pescado', 'distribuidora de pescados atacado', 'pescado atacado', 'frutos do mar atacado', 'distribuidora de frutos do mar', 'distribuidora de mariscos atacado', 'distribuidor de camarao atacado', 'distribuidor de camarão atacado', 'distribuidor de salmao', 'distribuidor de salmão', 'distribuidor de tilapia', 'distribuidor de tilápia', 'distribuidor de bacalhau', 'distribuidor de polvo', 'distribuidor de lula', 'distribuidor de filetes de peixe', 'distribuidor de peixe fresco', 'distribuidor de peixe congelado', 'distribuidor de peixe importado', 'distribuidora de peixes para restaurantes', 'distribuidora de peixes para sushi', 'distribuidora de peixes para japonesa', 'distribuidora de peixes para frutos do mar', 'distribuidora de peixes premium', 'distribuidora de pescados resfriados', 'distribuidora de pescados congelados', 'fornecedor de peixes food service', 'comercio atacadista de pescados', 'comércio atacadista de pescados', 'representante comercial pescados'],
    'distribuidoras de embutidos': ['distribuidora de embutidos', 'distribuidoras de embutidos', 'distribuidor de embutidos', 'distribuidores de embutidos', 'embutidos atacado', 'atacadista de embutidos', 'atacado de embutidos', 'fornecedor de embutidos', 'fornecedora de embutidos', 'comercio atacadista de embutidos', 'comércio atacadista de embutidos', 'distribuidora de presunto atacado', 'distribuidora de mortadela atacado', 'distribuidora de salame atacado', 'distribuidora de salsicha atacado', 'distribuidora de linguica atacado', 'distribuidora de linguiça atacado', 'distribuidora de copa atacado', 'distribuidora de bacon atacado', 'distribuidora de blanquet atacado', 'distribuidora de chouriço atacado', 'distribuidora de chourico atacado', 'distribuidora de embutidos artesanais', 'distribuidora de embutidos importados', 'distribuidora de frios e embutidos', 'distribuidora de embutidos para padarias', 'distribuidora de embutidos para restaurantes', 'distribuidora de embutidos para mercados', 'distribuidora de embutidos para food service', 'distribuidora de embutidos perdigao distribuidora', 'distribuidora de embutidos perdigão distribuidora', 'distribuidora de embutidos sadia distribuidora', 'distribuidora de embutidos seara distribuidora', 'distribuidora de embutidos premium', 'distribuidora de embutidos suinos', 'distribuidora de embutidos suínos', 'representante comercial embutidos', 'distribuidora frios atacado embutidos', 'logistica de embutidos', 'logística de embutidos'],
    'distribuidoras de doces': ['distribuidora de doces', 'distribuidor de doces', 'doces atacado', 'distribuidora de balas', 'atacadista de doces', 'atacado de balas', 'fornecedor de doces', 'doces e guloseimas atacado', 'distribuidora de chocolates', 'atacado de chocolates', 'distribuidora de bombons', 'distribuidor de chicletes', 'distribuidor de pirulitos', 'distribuidor de salgadinhos', 'distribuidor de biscoitos', 'distribuidor de bolachas', 'distribuidor de wafer', 'distribuidor de balinhas', 'fornecedor para festas doces', 'doces para revenda', 'doces para festas atacado', 'distribuidora de docinhos', 'doces gourmet atacado', 'doces importados atacado', 'paçoca atacado', 'pacoca atacado', 'doces tradicionais atacado', 'balas e doces atacado', 'guloseimas atacado', 'salgadinhos e doces atacado', 'distribuidores de doces', 'distribuidoras de doces'],
    'distribuidoras de material hospitalar': ['material hospitalar', 'material medico', 'produtos hospitalares', 'equipamentos hospitalares distribuidor', 'insumos hospitalares atacado', 'material medico distribuidor', 'distribuidora de material hospitalar', 'distribuidor de material hospitalar', 'distribuidores de material hospitalar', 'distribuidoras de material hospitalar'],
    'distribuidoras de produtos hospitalares': ['material hospitalar', 'produtos hospitalares', 'insumos hospitalares fornecedor', 'produtos medicos distribuidor', 'descartaveis hospitalares atacado', 'distribuidora de produtos hospitalares', 'distribuidor de produtos hospitalares', 'distribuidores de produtos hospitalares', 'distribuidoras de produtos hospitalares'],
    'distribuidoras de gases industriais': ['gases industriais', 'distribuidora de gases', 'distribuidor de gases industriais', 'oxigenio', 'oxigênio', 'acetileno', 'gas industrial', 'gás industrial', 'distribuidor de oxigenio', 'distribuidor de oxigênio', 'distribuidor de acetileno', 'argonio', 'argônio', 'distribuidor de argonio', 'nitrogenio', 'nitrogênio', 'distribuidor de nitrogenio', 'hidrogenio', 'hidrogênio', 'distribuidor de hidrogenio', 'distribuidor de co2', 'co2 industrial', 'gases medicinais', 'distribuidora de gases medicinais', 'distribuidor de gas helio', 'helio industrial', 'hélio industrial', 'cilindros de gas', 'cilindros de gás', 'recarga de cilindros', 'distribuidor de gas para solda', 'gas de solda', 'gás de solda', 'distribuidor de gases especiais', 'gases especiais', 'gases para industria', 'gases para indústria', 'gases criogenicos', 'gases criogênicos', 'distribuidor de gases criogenicos', 'envase de gases', 'distribuidor de gases para hospital', 'distribuidora de gases industriais', 'distribuidores de gases industriais', 'distribuidoras de gases industriais'],
    'distribuidores de material médico hospitalar': ['material medico', 'material hospitalar', 'fornecedor de equipamentos medicos', 'insumos medicos distribuidor', 'material cirurgico atacado', 'distribuidora de material medico hospitalar', 'distribuidor de material medico hospitalar', 'distribuidores de material medico hospitalar', 'distribuidoras de material medico hospitalar'],
    'distribuidores de água': ['distribuidora de agua', 'distribuidora de água', 'distribuidor de agua', 'distribuidor de água', 'distribuidoras de agua', 'distribuidoras de água', 'distribuidora de agua mineral', 'distribuidora de água mineral', 'distribuidor de agua mineral', 'distribuidora de galao', 'distribuidora de galão', 'distribuidora de galoes', 'distribuidora de galões', 'fornecedor de agua mineral', 'fornecedor de água mineral', 'fornecedora de agua mineral', 'deposito de agua mineral', 'depósito de água mineral', 'deposito de agua', 'depósito de água', 'venda de agua mineral', 'venda de água mineral', 'entrega de agua', 'entrega de água', 'entrega de agua mineral', 'entrega de galao', 'entrega de galão', 'tele agua', 'tele água', 'tele entrega de agua', 'agua mineral em domicilio', 'água mineral em domicílio', 'distribuidor de agua e gas', 'distribuidor de água e gás', 'distribuidora de agua e gas', 'distribuidora de água e gás', 'agua e gas distribuidora', 'água e gás distribuidora', 'distribuidora agua de coco', 'distribuidora de bebedouros', 'comercio de agua mineral', 'comércio de água mineral', 'agua mineral entrega', 'galao de agua distribuidor', 'agua mineral para empresas', 'distribuidores de agua'],
    'distribuidores de refrigerantes': ['distribuidora de refrigerantes', 'distribuidor de refrigerantes', 'distribuidores de refrigerantes', 'distribuidoras de refrigerantes', 'atacadista de refrigerantes', 'atacado de refrigerantes', 'fornecedor de refrigerantes', 'fornecedora de refrigerantes', 'deposito de refrigerantes', 'depósito de refrigerantes', 'distribuicao de refrigerantes', 'distribuição de refrigerantes', 'venda de refrigerantes em atacado', 'comercio atacadista de refrigerantes', 'comércio atacadista de refrigerantes', 'distribuidora de bebidas refrigerantes', 'distribuidora coca cola', 'distribuidora pepsi', 'distribuidora ambev refrigerantes', 'distribuidora guarana', 'distribuidora guaraná', 'distribuidora de refrigerantes regionais', 'distribuidora de refrigerantes em lata', 'distribuidora de refrigerantes pet', 'revendedor de refrigerantes', 'distribuidor exclusivo refrigerantes', 'distribuidora autorizada refrigerantes', 'distribuidora de refrigerantes para bares', 'distribuidora de refrigerantes para restaurantes', 'distribuidora de refrigerantes para mercados', 'representante refrigerantes', 'distribuidor regional refrigerantes', 'distribuidora de refrescos', 'logistica de refrigerantes', 'logística de refrigerantes', 'fornecedor atacadista de refrigerantes', 'distribuidora bebidas nao alcoolicas refrigerantes', 'distribuidora soft drinks', 'distribuidora de tubaina', 'distribuidora de tubaína'],
    'distribuidores de cervejas': ['distribuidora de cervejas', 'distribuidor de cervejas', 'distribuidores de cervejas', 'distribuidoras de cervejas', 'atacadista de cervejas', 'atacado de cervejas', 'fornecedor de cervejas', 'fornecedora de cervejas', 'deposito de cervejas', 'depósito de cervejas', 'distribuicao de cervejas', 'distribuição de cervejas', 'distribuidora de cerveja artesanal', 'distribuidora de cerveja importada', 'distribuidora de cerveja premium', 'distribuidora ambev cervejas', 'distribuidora heineken', 'distribuidora petropolis cervejas', 'distribuidora itaipava', 'distribuidora brahma', 'distribuidora skol', 'distribuidora de chopp', 'distribuidora de chope', 'distribuidora chopperia', 'distribuidor regional de cervejas', 'distribuidora de cervejas para bares', 'distribuidora de cervejas para restaurantes', 'distribuidora de cervejas para eventos', 'distribuidora de cervejas long neck', 'distribuidora de cervejas em garrafa', 'distribuidora de cervejas em lata', 'distribuidora de cervejas em barril', 'representante cervejas', 'comercio atacadista de cervejas', 'comércio atacadista de cervejas', 'logistica de cervejas', 'logística de cervejas', 'distribuidora autorizada cervejas', 'fornecedor cerveja atacado', 'distribuidora de bebidas alcoolicas cervejas', 'distribuidora de bebidas alcoólicas cervejas'],
    'distribuidores de pêssegos': ['pessego', 'pessegos', 'distribuidor de pessegos', 'fruta', 'distribuidora de pessegos', 'distribuidor de pêssegos', 'distribuidores de pessegos', 'distribuidoras de pessegos'],

    // ===== TRANSPORTES E LOGÍSTICA =====
    'transportadoras': ['transportadora', 'transportadoras', 'transporte', 'logistica', 'logística', 'frete', 'mudancas', 'mudanças', 'caminhao', 'caminhão', 'transporte de cargas', 'transporte rodoviario', 'transporte rodoviário', 'frete de cargas', 'transportador autonomo', 'transportadora de cargas', 'logistica de transporte', 'transportadora rodoviaria', 'transportadora rodoviária', 'transporte fracionado', 'transporte de carga seca', 'transporte refrigerado', 'transporte de carga viva', 'transporte de produtos perigosos', 'cooperativa de transportes', 'transportadora intermunicipal', 'transportadora interestadual', 'frete dedicado', 'transporte expresso', 'transporte de mudancas', 'fretamento de caminhoes'],
    'empresas de logística': ['logistica', 'logística', 'operador logistico', 'operador logístico', 'armazenagem', 'centro de distribuicao', 'centro de distribuição', 'empresa de logistica', 'empresa de logística', 'logistica integrada', 'logística integrada', 'logistica reversa', 'logística reversa', '4pl', '3pl', 'gestao de armazem', 'gestão de armazém', 'cross docking', 'fulfillment', 'last mile', 'transporte e logistica', 'distribuicao logistica', 'distribuição logística', 'roteirizacao', 'roteirização', 'wms', 'tms', 'operadora logistica', 'operadora logística', 'logistica de armazenagem', 'logistica de transporte', 'logística de transporte', 'logistica e-commerce'],
    'locadoras de veículos': ['locadora de veiculos', 'aluguel de carros', 'rent a car', 'locacao de carros', 'locação de carros', 'locadora de carros', 'rental car', 'aluguel de veiculos', 'locacao de frotas', 'locação de frotas', 'rent a car empresa', 'aluguel de carro empresa', 'locacao veicular', 'locadora de automóveis'],
    'empresas de motoboy': ['motoboy', 'motoboys', 'motofrete', 'entrega moto', 'entregas moto', 'servico de motoboy', 'empresa de motoboy', 'cooperativa de motoboys', 'agencia de motoboy', 'motoboy expresso', 'motoboy 24 horas', 'entrega rapida moto', 'entrega expressa moto', 'tele entrega moto', 'delivery motoboy', 'motoboy delivery', 'motofretista', 'motofretistas', 'transporte de pequenas cargas', 'entrega de documentos moto', 'entrega de encomendas moto', 'logistica motoboy', 'motoboy corporativo', 'motoboy para empresas', 'frete moto', 'motoboy autonomo', 'motoboy 24h', 'entregas urbanas moto', 'frete moto urbano', 'mensageiro motoboy', 'transportadora motoboy', 'motoboy bancario'],
    'frotistas': ['frotista', 'frotistas', 'frota', 'frotas', 'gestao de frota', 'gestão de frota', 'gestao de frotas', 'gestão de frotas', 'locadora de frotas', 'locadora de veiculos frotas', 'locadora de veículos frotas', 'aluguel de frotas', 'frota corporativa', 'frota empresarial', 'gestao corporativa de frota', 'frota dedicada', 'gerenciamento de frotas', 'rastreamento de frotas', 'rastreador veicular frota', 'frota leve', 'frota pesada', 'frota empresa transporte', 'empresa de frotas', 'transportadora frotista', 'fleet management', 'terceirizacao de frotas', 'terceirização de frotas', 'frota terceirizada', 'frota de caminhoes', 'frota de caminhões', 'frota de carros corporativos', 'frota de utilitarios', 'frota de utilitários', 'frota de vans', 'manutencao de frotas', 'manutenção de frotas', 'consultoria em frotas', 'frota outsourcing'],
    'empresas com frota própria': ['frota', 'frota propria', 'frota corporativa', 'gestao de frotas', 'gestão de frotas', 'frota de veiculos', 'frota de veículos', 'empresa com veiculos proprios', 'gestao de veiculos corporativos'],
    'vans escolares': ['van escolar', 'transporte escolar', 'transporte de alunos', 'van para escola', 'transporte coletivo escolar', 'micro escolar', 'van para transporte escolar', 'van de alunos'],
    'táxis e cooperativas': ['taxi', 'táxi', 'taxis', 'táxis', 'cooperativa de taxi', 'cooperativa de táxi', 'cooperativa de taxistas', 'cooperativa de táxis', 'radiotaxi', 'radio taxi', 'rádio táxi', 'ponto de taxi', 'ponto de táxi', 'central de taxi', 'central de táxi', 'taxista', 'taxistas', 'taxi executivo', 'táxi executivo', 'taxi 24 horas', 'taxi aeroporto', 'táxi aeroporto', 'transfer taxi', 'cooperativa de transporte', 'sindicato de taxistas', 'cooperativa de motoristas taxi', 'taxi local', 'serviço de táxi', 'servico de taxi', 'frota de taxi', 'frota de táxi', 'taxi tradicional', 'taxi acessivel', 'táxi acessível', 'cooperativa transporte taxi', 'taxi turismo', 'taxi turistico', 'táxi turístico'],
    'motoristas de aplicativo': ['motorista de aplicativo', 'motoristas de aplicativo', 'uber', 'transporte por aplicativo', '99', '99 pop', 'cabify', 'lyft', 'indrive', 'app de transporte', 'aplicativo de transporte', 'aplicativo de mobilidade', 'mobilidade urbana app', 'corrida por aplicativo', 'motorista uber', 'motorista 99', 'motorista de app', 'parceiro uber', 'parceiro 99', 'driver app', 'driver partner', 'transporte privado por aplicativo', 'cooperativa de motoristas de aplicativo', 'associacao de motoristas de aplicativo', 'associação de motoristas de aplicativo', 'sindicato de motoristas de aplicativo', 'aluguel de carro para uber', 'aluguel para motoristas de aplicativo', 'frota uber', 'frota 99', 'frota de aplicativo', 'aplicativo de corrida', 'sucursal motorista app', 'app de carona', 'corrida via app', 'motorista por aplicativo'],
    'empresas de turismo': ['agencia de turismo', 'agencias de turismo', 'agencia de viagens', 'agencias de viagens', 'turismo receptivo', 'receptivo turistico', 'operadora de turismo', 'operadoras de turismo', 'agencia de viagens e turismo', 'turismo emissivo', 'turismo nacional', 'turismo internacional', 'pacotes de viagens', 'pacotes turisticos', 'turismo de aventura', 'turismo ecologico', 'turismo rural', 'turismo religioso', 'turismo cultural', 'turismo corporativo', 'turismo de negocios', 'turismo escolar', 'turismo nautico', 'cruzeiros', 'pacotes de cruzeiros', 'agencia de cruzeiros', 'consultor de viagens', 'viagens personalizadas', 'agencia online de viagens', 'turismo personalizado', 'cvc viagens', 'agencia disney'],

    // ===== ESCRITÓRIOS E SERVIÇOS PROFISSIONAIS =====
    'escritórios': ['escritorio', 'escritório', 'escritorios', 'escritórios', 'sala comercial', 'salas comerciais', 'sala empresarial', 'salas empresariais', 'centro empresarial escritorio', 'centro empresarial', 'centro comercial escritorio', 'edificio comercial escritorio', 'edifício comercial escritório', 'escritorio compartilhado', 'escritorio coworking', 'coworking escritorio', 'sala privativa coworking', 'escritorio virtual', 'escritório virtual', 'escritorios virtuais', 'escritorios virtuais coworking', 'escritorio empresarial', 'escritorio executivo', 'escritorio profissional', 'escritorio de servicos', 'escritorio de serviços', 'escritorio comercial', 'escritorio para alugar', 'escritorio para empresas', 'escritorio para profissionais liberais', 'escritorio compartilhado coworking', 'escritorio de representacao', 'escritorio de representação', 'escritorio satelite', 'sala de reuniao escritorio', 'sala de reunião', 'escritorio premium', 'escritorio executivo coworking', 'escritorio com endereco fiscal', 'endereco fiscal escritorio', 'caixa postal escritorio', 'business center escritorio'],
    'coworkings': ['coworking', 'coworkings', 'co-working', 'espaco compartilhado', 'espacos compartilhados', 'escritorio compartilhado', 'escritorios compartilhados', 'escritorio coletivo', 'espaco colaborativo', 'sala compartilhada', 'salas compartilhadas', 'salas comerciais compartilhadas', 'estacao de trabalho compartilhada', 'work cafe', 'business center', 'centro de negocios', 'sala privativa coworking', 'coworking corporativo', 'coworking criativo', 'hub de inovacao', 'hub coworking', 'coworking hub', 'espaco para freelancer', 'espaco de trabalho flexivel', 'sala de reuniao coworking', 'auditorio coworking', 'wework', 'regus', 'iwg', 'coworking premium', 'coworking 24 horas', 'coworking startup', 'coworking flex'],
    'escritórios de contabilidade': ['escritorio de contabilidade', 'escritório de contabilidade', 'escritorios de contabilidade', 'contabilidade', 'contabil', 'contábil', 'contador', 'contadores', 'contadora', 'empresa de contabilidade', 'empresas de contabilidade', 'assessoria contabil', 'assessoria contábil', 'consultoria contabil', 'consultoria contábil', 'contabilidade empresarial', 'contabilidade tributaria', 'contabilidade tributária', 'contabilidade fiscal', 'contabilidade trabalhista', 'departamento pessoal contabilidade', 'dp contabilidade', 'escrituracao contabil', 'escrituração contábil', 'imposto de renda contabilidade', 'declaracao imposto de renda contador', 'abertura de empresa contabilidade', 'mei contabilidade', 'simples nacional contabilidade', 'lucro real contabilidade', 'lucro presumido contabilidade', 'crc contador', 'contador online', 'contabilidade online', 'contabilidade digital', 'escritorio contabil digital', 'sescon contabilidade', 'auditoria contabil', 'auditoria contábil', 'pericia contabil', 'perícia contábil', 'contabilidade rural', 'contabilidade hospitalar', 'contabilidade condominio'],
    'escritórios de advocacia': ['escritorio de advocacia', 'escritório de advocacia', 'escritorios de advocacia', 'advocacia', 'advogado', 'advogados', 'advogada', 'sociedade de advogados', 'banca de advocacia', 'firma de advocacia', 'escritorio juridico', 'escritório jurídico', 'consultoria juridica', 'consultoria jurídica', 'assessoria juridica', 'assessoria jurídica', 'advocacia empresarial', 'advocacia trabalhista', 'advocacia tributaria', 'advocacia tributária', 'advocacia previdenciaria', 'advocacia previdenciária', 'advocacia civel', 'advocacia cível', 'advocacia criminal', 'advocacia familia', 'advocacia família', 'advocacia de familia', 'advocacia consumidor', 'advocacia do consumidor', 'advocacia imobiliaria', 'advocacia imobiliária', 'advocacia ambiental', 'advocacia digital', 'advocacia tecnologia', 'advocacia bancaria', 'advocacia bancária', 'advocacia contratual', 'advocacia internacional', 'oab escritorio', 'oab advogado', 'sociedade individual de advocacia', 'escritorio jurídico empresarial', 'escritorio direito empresarial'],
    'escritórios de arquitetura': ['escritorio de arquitetura', 'escritorios de arquitetura', 'arquiteto', 'arquitetos', 'arquitetura', 'arquitetura e urbanismo', 'estudio de arquitetura', 'studio de arquitetura', 'arquitetura corporativa', 'arquitetura residencial', 'arquitetura comercial', 'arquitetura hospitalar', 'arquitetura sustentavel', 'arquitetura paisagistica', 'projeto arquitetonico', 'projetos arquitetonicos', 'arquiteta', 'arquitetas', 'consultoria em arquitetura', 'projetos de arquitetura', 'firma de arquitetura', 'gabinete de arquitetura', 'arquitetura e interiores', 'arquitetura e construcao', 'arquitetura e engenharia', 'projetos arquitetonicos personalizados', 'arquitetura sob medida', 'design arquitetonico', 'planejamento arquitetonico', 'consultoria arquitetonica', 'projetos residenciais arquitetura', 'projetos comerciais arquitetura'],
    'arquitetos': ['arquiteto', 'arquitetos', 'arquiteta', 'arquitetas', 'arquitetura', 'escritorio de arquitetura', 'escritório de arquitetura', 'escritorios de arquitetura', 'estudio de arquitetura', 'estúdio de arquitetura', 'studio de arquitetura', 'studio arquitetura', 'projeto arquitetonico', 'projeto arquitetônico', 'projetos arquitetonicos', 'projeto de arquitetura', 'projetos de arquitetura', 'arquiteto residencial', 'arquiteto comercial', 'arquiteto corporativo', 'arquiteto de interiores', 'arquitetura de interiores', 'arquiteto urbanista', 'urbanismo arquitetura', 'arquitetura sustentavel', 'arquitetura sustentável', 'arquitetura paisagistica', 'arquitetura paisagística', 'paisagismo arquitetura', 'arquitetura hospitalar', 'arquitetura escolar', 'arquitetura industrial', 'arquitetura de varejo', 'arquitetura retail', 'consultoria em arquitetura', 'aprovacao de projetos arquitetura', 'aprovação de projetos', 'projeto executivo arquitetura', 'projeto legal arquitetura', 'compatibilizacao projetos arquitetura', 'compatibilização projetos', 'as built arquitetura', 'crea arquiteto', 'cau arquiteto', 'arquiteto de luxo', 'arquiteto premium'],
    'imobiliárias': ['imobiliaria', 'imobiliárias', 'imobiliarias', 'imobiliária', 'corretor de imoveis', 'corretor de imóveis', 'corretora de imoveis', 'corretora de imóveis', 'venda de imoveis', 'aluguel de imoveis', 'locacao de imoveis', 'locação de imóveis', 'administradora de imoveis', 'administradora de imóveis', 'imobiliaria residencial', 'imobiliaria comercial', 'imobiliária comercial', 'imobiliaria de luxo', 'imobiliária de luxo', 'imobiliaria de praia', 'imobiliaria de campo', 'imoveis novos', 'imóveis novos', 'imoveis usados', 'imoveis para temporada', 'imobiliaria temporada', 'consultoria imobiliaria', 'consultoria imobiliária', 'rede imobiliaria', 'franquia imobiliaria', 'franquia imobiliária', 'imobiliaria boutique', 'imoveis comerciais', 'imóveis comerciais', 'imobiliaria condominio', 'imobiliária condomínio', 'imobiliaria rural', 'imobiliária rural', 'venda de terrenos', 'venda de apartamentos', 'venda de casas', 'venda de salas comerciais'],
    'corretoras de seguros': ['corretora de seguros', 'corretoras de seguros', 'seguros', 'seguradora', 'corretor de seguros', 'corretores de seguros', 'corretagem de seguros', 'seguros em geral', 'seguros automotivo', 'seguro auto', 'seguros residenciais', 'seguro residencial', 'seguros empresariais', 'seguro empresarial', 'seguro de vida', 'seguros de vida', 'seguro saude', 'seguros saude', 'seguro viagem', 'seguros patrimoniais', 'seguro patrimonial', 'seguro condominio', 'seguro frota', 'seguro de transporte', 'consultoria em seguros', 'planejamento de seguros', 'corretora de seguros e planos', 'corretora de seguros generalista', 'corretora de saude', 'seguro veicular', 'corretora autorizada', 'gerenciadora de seguros'],

    // ===== TECNOLOGIA =====
    'eletrônicos': ['eletronicos', 'eletrônicos', 'eletronica', 'eletrônica', 'loja de eletronicos', 'loja de eletrônicos', 'comercio de eletronicos', 'comércio de eletrônicos', 'casa de eletronicos', 'casa de eletrônicos', 'mundo dos eletronicos', 'mundo dos eletrônicos', 'rei dos eletronicos', 'rei dos eletrônicos', 'magazine de eletronicos', 'magazine de eletrônicos', 'eletronica e informatica', 'eletrônica e informática', 'loja de informatica', 'loja de informática', 'celular eletronico loja', 'gadgets', 'loja de gadgets', 'eletroportateis loja', 'eletroportáteis loja', 'tv som e video', 'tv som e vídeo', 'audio video loja', 'áudio vídeo loja', 'eletrodomesticos eletronicos', 'eletronica popular', 'lojas de eletro', 'eletronica de consumo', 'eletrônica de consumo', 'consumer electronics', 'eletrônicos importados', 'eletronicos importados', 'eletronicos profissionais', 'eletrônicos profissionais', 'eletronica industrial loja', 'eletrônica industrial loja'],
    'lojas de informática': ['informatica', 'informática', 'computadores', 'notebook', 'hardware', 'loja de informática', 'loja de informatica', 'casa do computador', 'mundo da informática', 'rei da informática', 'império da informática', 'pc shop', 'computer shop', 'casa do hardware', 'mundo do hardware', 'computadores e periféricos', 'computadores e perifericos', 'computadores e notebooks', 'notebooks loja', 'desktop loja', 'pc gamer loja', 'casa do gamer', 'pc montado', 'monitor loja', 'monitores', 'teclado e mouse loja', 'periféricos', 'perifericos', 'impressoras loja', 'cartuchos e toners', 'recarga de cartuchos', 'componentes para pc', 'placa de video loja', 'placa de vídeo loja', 'memória ram loja', 'ssd loja', 'hd loja', 'assistência informática loja'],
    'lojas de celular': ['celular', 'smartphone', 'acessorios celular', 'acessórios celular', 'telefonia', 'loja de celulares', 'loja de celular', 'casa do celular', 'mundo do celular', 'rei do celular', 'império do celular', 'casa do smartphone', 'smartphone loja', 'celulares e acessorios', 'celulares e acessórios', 'capinhas de celular', 'casa das capinhas', 'pelicula celular', 'película celular', 'iphone loja', 'samsung loja', 'xiaomi loja', 'motorola loja', 'celular usado', 'celular novo', 'celular seminovo', 'troca de celulares', 'compra venda celular', 'desbloqueio de celular', 'assistencia celular loja', 'assistência celular loja', 'troca de tela celular', 'reparo celular', 'fones de ouvido loja', 'fones bluetooth loja', 'carregadores loja', 'capa e película'],
    'empresas de desenvolvimento de software': ['desenvolvimento de software', 'software house', 'fabrica de software', 'dev house', 'tech company', 'empresa de tecnologia', 'startup de software', 'programacao sob demanda', 'programação sob demanda', 'tech house', 'empresa de sistemas', 'startup software', 'programacao empresa', 'aplicativos empresa'],
    'empresas de consultoria em ti': ['consultoria em ti', 'consultoria em t.i.', 'consultoria de tecnologia', 'consultoria tecnologia da informação', 'consultoria tecnologia da informacao', 'consultoria em tecnologia', 'consultoria de sistemas', 'consultoria erp', 'consultoria sap', 'consultoria salesforce', 'consultoria oracle', 'consultoria microsoft', 'consultoria bi', 'consultoria business intelligence', 'consultoria de dados', 'consultoria em dados', 'consultoria em cloud', 'consultoria em nuvem', 'consultoria devops', 'consultoria agil', 'consultoria ágil', 'consultoria scrum', 'consultoria em projetos de ti', 'consultoria em transformação digital', 'consultoria em transformacao digital', 'consultoria de software', 'fábrica de software', 'fabrica de software', 'desenvolvimento de software empresa', 'consultoria em arquitetura de ti', 'consultoria em segurança da informação', 'consultoria em ciberseguranca', 'consultoria em integração de sistemas', 'consultoria em integracao de sistemas', 'consultoria em redes', 'consultoria em automação', 'consultoria em automacao', 'consultoria em rpa', 'rpa consultoria', 'sap consultoria', 'consultoria nuvem aws', 'consultoria azure', 'consultoria google cloud', 'service desk consultoria'],
    'empresas de infraestrutura de ti': ['infraestrutura de ti', 'infraestrutura t.i.', 'infraestrutura tecnologia da informação', 'datacenter', 'data center', 'rede', 'redes corporativas', 'redes empresariais', 'cabeamento estruturado', 'cabeamento de rede', 'cabeamento óptico', 'cabeamento optico', 'instalação de rede', 'instalacao de rede', 'instalação de servidores', 'servidores empresa', 'servidores corporativos', 'redes wireless', 'wifi corporativo', 'wifi empresarial', 'instalação de wifi', 'rede sem fio empresa', 'switches e roteadores', 'firewall corporativo', 'firewall empresarial', 'instalação de firewall', 'instalacao de firewall', 'monitoramento de rede', 'gerenciamento de rede', 'cloud privada', 'cloud privada empresa', 'cloud híbrida', 'cloud hibrida', 'virtualização', 'virtualizacao', 'vmware empresa', 'hyperv empresa', 'storage corporativo', 'backup corporativo', 'backup empresa', 'disaster recovery', 'continuidade de negocios ti', 'noc empresa', 'helpdesk empresa', 'service desk empresa', 'mesa de serviços ti', 'outsourcing de ti', 'gestao de ambientes ti'],
    'empresas de suporte técnico': ['suporte tecnico', 'assistencia tecnica', 'help desk', 'ti suporte', 'manutencao de computadores', 'manutenção de computadores', 'suporte de ti', 'assistencia de informatica', 'assistência de informática'],
    'empresas de telecomunicações': ['telecomunicacoes', 'telecom', 'telefonia', 'empresa de telecomunicacoes', 'empresas de telecom', 'operadora de telecomunicacoes', 'operadoras de telefonia', 'telefonia movel', 'telefonia fixa', 'servicos de telecomunicacoes', 'infraestrutura de telecom', 'redes de telecomunicacoes', 'projetos de telecomunicacoes', 'instalacao de antenas telecom', 'manutencao de antenas telecom', 'rede de fibra optica', 'instalacao de fibra optica', 'manutencao de redes telecom', 'telefonia corporativa', 'pabx telefonia', 'voip telefonia', 'telefonia ip', 'central telefonica', 'centrais telefonicas', 'cabeamento estruturado telecom', 'telecomunicacoes industriais', 'consultoria em telecomunicacoes', 'engenharia de telecomunicacoes', 'integracao de telecom', 'sistemas de telefonia', 'telecom corporativa', 'telecom empresarial'],
    'provedores de internet': ['provedor de internet', 'provedores de internet', 'fibra optica', 'internet fibra', 'internet via fibra', 'isp', 'provedor isp', 'internet corporativa', 'link dedicado', 'internet dedicada', 'internet empresarial', 'internet residencial', 'banda larga', 'internet banda larga', 'internet rural', 'internet via radio', 'wireless internet', 'internet wireless', 'pequeno provedor', 'provedor regional', 'provedor local', 'rede de fibra optica provedor', 'fttx', 'fttp', 'ftth', 'gpon', 'provedor metro ethernet', 'provedor de fibra', 'internet de alta velocidade', 'planos de internet', 'wifi residencial', 'provedor de banda larga', 'provedor wisp'],
    'empresas de data center': ['data center', 'datacenter', 'hospedagem', 'hospedagem dedicada', 'colocation', 'co-location', 'data center colocation', 'data center tier 3', 'data center tier iii', 'data center tier 4', 'data center tier iv', 'sala cofre', 'sala-cofre', 'data center modular', 'data center empresarial', 'data center corporativo', 'data center privado', 'data center premium', 'cloud data center', 'data center cloud', 'data center brasil', 'hospedagem de servidores', 'servidores dedicados', 'rack data center', 'aluguel de rack', 'space data center', 'energia para data center', 'climatização data center', 'climatizacao data center', 'segurança data center', 'monitoramento data center', 'noc data center', 'data center 24x7', 'data center alta disponibilidade', 'cloud privada data center', 'cloud hibrida data center', 'edge data center', 'micro data center', 'infraestrutura crítica de ti', 'data center sustentável', 'data center sustentavel', 'data center de tecnologia'],
    'empresas de cloud computing': ['cloud computing', 'nuvem', 'computacao em nuvem', 'computação em nuvem', 'serviços em nuvem', 'servicos em nuvem', 'serviços de cloud', 'aws partner', 'aws cloud', 'aws cloud partner', 'amazon web services', 'azure cloud', 'microsoft azure', 'azure partner', 'google cloud platform', 'gcp', 'gcp partner', 'consultoria aws', 'consultoria azure', 'consultoria gcp', 'migração para nuvem', 'migracao para nuvem', 'cloud migration', 'cloud migration partner', 'iaas', 'paas', 'saas empresa', 'cloud iaas', 'cloud paas', 'multicloud', 'multi cloud', 'multi-cloud', 'cloud híbrida', 'cloud hibrida', 'cloud privada', 'cloud pública', 'cloud publica', 'devops cloud', 'kubernetes empresa', 'gestao kubernetes', 'orquestração de containers', 'orquestracao de containers', 'serverless', 'serverless empresa', 'cloud finops', 'finops cloud', 'gestão de custos cloud', 'consultoria nuvem'],
    'empresas de cibersegurança': ['ciberseguranca', 'cibersegurança', 'seguranca da informacao', 'segurança da informação', 'cyber security', 'cybersecurity', 'cyber defense', 'soc', 'security operations center', 'soc empresa', 'noc soc', 'pentest', 'pentest empresa', 'teste de invasão', 'teste de invasao', 'auditoria de segurança', 'auditoria de seguranca', 'auditoria iso 27001', 'iso 27001 consultoria', 'lgpd consultoria', 'consultoria lgpd', 'consultoria gdpr', 'gdpr', 'siem', 'siem empresa', 'edr', 'xdr', 'mdr', 'mdr empresa', 'firewall corporativo', 'firewall next generation', 'ngfw', 'antivirus corporativo', 'antivírus corporativo', 'endpoint security', 'segurança de endpoint', 'seguranca de endpoint', 'gestão de identidade', 'iam', 'pam', 'gerenciamento de privilegios', 'segurança em nuvem', 'cloud security', 'devsecops', 'segurança ofensiva', 'red team', 'blue team', 'cyber resilience', 'resposta a incidentes', 'forense digital', 'forensics', 'consultoria em segurança da informação'],
    'empresas de automação comercial': ['automacao comercial', 'automação comercial', 'pdv', 'pdv automacao', 'sistema para comercio', 'sistema para comércio', 'sistema pdv', 'frente de caixa pdv', 'sat fiscal', 'sat cf-e', 'nfc-e', 'emissor de nfce', 'cupom fiscal eletronico', 'cupom fiscal eletrônico', 'erp para varejo', 'erp comercial', 'sistema gestao comercial', 'sistema de gestão comercial', 'software para restaurante pdv', 'software para padaria pdv', 'sistema para supermercado', 'sistema para farmacia', 'sistema para farmácia', 'leitor de codigo de barras pdv', 'leitor de código de barras pdv', 'gaveta de dinheiro automacao', 'impressora fiscal', 'impressora termica', 'impressora térmica', 'balanca comercial', 'balança comercial', 'maquina de cartao automacao', 'tef integracao', 'tef integração', 'pinpad', 'pinpad tef', 'automacao para loja', 'automação para loja', 'consultoria automacao comercial', 'instalacao automacao comercial', 'manutencao pdv'],
    'empresas de automação industrial': ['automacao industrial', 'automação industrial', 'instrumentacao industrial', 'instrumentação industrial', 'clp programacao', 'clp programação', 'plc industrial', 'plc programacao', 'plc programação', 'painel eletrico industrial', 'painel elétrico industrial', 'painel de comando industrial', 'painel de automacao', 'painel de automação', 'scada', 'sistema scada', 'ihm interface', 'ihm industrial', 'inversor de frequencia', 'inversor de frequência', 'soft starter', 'projeto eletrico industrial automacao', 'projeto elétrico industrial automação', 'engenharia de automacao', 'engenharia de automação', 'integradora de automacao', 'integradora de automação', 'sensores industriais', 'transmissores industriais', 'medidores industriais', 'valvulas industriais automacao', 'válvulas industriais automação', 'controle de processo industrial', 'sdcd', 'rede industrial profibus', 'modbus industrial', 'ethernet industrial', 'robotica industrial', 'robótica industrial', 'celula robotizada', 'célula robotizada', 'manutencao automacao industrial', 'manutenção automação industrial', 'retrofit industrial automacao'],
    'empresas de cftv': ['cftv', 'cameras de seguranca', 'camera de seguranca', 'circuito fechado de tv', 'instalacao de cftv', 'manutencao de cftv', 'projeto de cftv', 'sistemas de cftv', 'cftv ip', 'cameras ip', 'monitoramento por cameras', 'monitoramento de cameras', 'video monitoramento', 'videomonitoramento', 'video vigilancia', 'videovigilancia', 'seguranca eletronica cftv', 'instalacao de cameras', 'manutencao de cameras', 'projeto de cameras', 'cftv residencial', 'cftv comercial', 'cftv condominial', 'cftv corporativo', 'cftv industrial', 'cameras hd', 'cameras 4k', 'dvr e nvr', 'central de monitoramento cftv', 'sistemas de gravacao cftv', 'integracao cftv', 'tecnico em cftv', 'instalador de cameras'],
    'empresas de controle de acesso': ['controle de acesso', 'catraca', 'biometria', 'leitor biométrico', 'leitor biometrico', 'leitor facial', 'reconhecimento facial', 'controle de ponto', 'relógio de ponto', 'relogio de ponto', 'ponto eletrônico', 'ponto eletronico', 'catracas eletrônicas', 'catracas eletronicas', 'torniquete', 'torniquetes', 'cancela automática', 'cancela automatica', 'porteiro eletrônico', 'porteiro eletronico', 'interfone empresarial', 'gestao de visitantes', 'gestão de visitantes', 'controle de visitantes', 'controle de portarias', 'controle de acesso predial', 'controle de acesso condomínio', 'controle de acesso condominio', 'controle de acesso industrial', 'controle de acesso corporativo', 'controle de acesso veicular', 'leitor rfid', 'rfid empresa', 'cartão de proximidade', 'cartao de proximidade', 'fechadura digital empresa', 'fechadura biométrica empresa', 'softwares de controle de acesso', 'access control', 'access control system', 'sistemas de portaria virtual', 'portaria remota', 'portaria virtual'],
    'empresas de alarmes': ['alarmes', 'alarme', 'sistema de alarme', 'sistemas de alarme', 'alarmes de seguranca', 'central de alarme', 'centrais de alarme', 'monitoramento de alarmes', 'instalacao de alarmes', 'manutencao de alarmes', 'projeto de alarme', 'alarmes residenciais', 'alarmes comerciais', 'alarmes industriais', 'alarmes condominiais', 'alarmes corporativos', 'alarme monitorado', 'sensores de alarme', 'sirenes de alarme', 'central de monitoramento de alarmes', 'segurança eletronica alarmes', 'integracao de alarmes', 'alarme com cameras', 'alarme via celular', 'alarme inteligente', 'alarme com aplicativo', 'alarme automotivo loja', 'alarmes patrimoniais', 'sistema antifurto', 'antifurto', 'alarme perimetral', 'alarme de incendio'],
    'empresas de monitoramento': ['monitoramento', 'central de monitoramento', 'vigilancia', 'vigilância', 'monitoramento 24h', 'monitoramento 24 horas', 'monitoramento eletrônico', 'monitoramento eletronico', 'central de alarme', 'central de alarmes', 'monitoramento de alarmes', 'monitoramento residencial', 'monitoramento comercial', 'monitoramento patrimonial', 'monitoramento por câmeras', 'monitoramento por cameras', 'monitoramento via cftv', 'monitoramento ip', 'monitoramento de frota', 'rastreamento de frota', 'rastreamento veicular', 'rastreador veicular empresa', 'rastreamento de cargas', 'monitoramento de cargas', 'monitoramento ambiental', 'monitoramento industrial', 'monitoramento online', 'verificação remota', 'verificacao remota', 'monitoramento e pronta resposta', 'pronta resposta', 'central 24h', 'central de operações', 'central de operacoes', 'monitoramento condominio', 'monitoramento condomínio', 'segurança eletrônica monitoramento', 'monitoramento de redes ti', 'noc monitoramento', 'monitoramento de servidores', 'soc monitoramento', 'monitoramento profissional'],
    'empresas de portaria remota': ['portaria', 'portaria remota', 'portaria virtual', 'portaria automatizada', 'portaria inteligente', 'controle de acesso remoto', 'portaria digital', 'controle de acesso predial', 'portaria sem presenca'],

    // ===== MARKETING E PUBLICIDADE =====
    'agências de marketing digital': ['marketing', 'agencia de marketing', 'marketing digital', 'agencia digital', 'digital agency', 'agencia de performance', 'agência de performance', 'marketing online empresa', 'gestao de trafego', 'gestão de tráfego', 'marketing empresa digital', 'empresa de marketing online', 'performance digital empresa'],
    'agências de publicidade': ['agencia de publicidade', 'agencias de publicidade', 'agencia de propaganda', 'agencias de propaganda', 'agencia de publicidade e propaganda', 'agencia full service', 'agencia digital publicidade', 'agencia de marketing', 'agencias de marketing', 'agencia de marketing digital', 'agencias de marketing digital', 'marketing publicitario', 'agencia criativa', 'agencias criativas', 'agencia integrada de comunicacao', 'agencia 360', 'agencia performance publicidade', 'agencia de midia', 'agencia de midia digital', 'agencia de branding e propaganda', 'agencia de propaganda corporativa', 'agencia publicitaria', 'agencias publicitarias', 'agencia de publicidade boutique', 'agencia de publicidade independente', 'estudio publicitario', 'consultoria em publicidade', 'agencia de propaganda regional', 'agencia de propaganda nacional', 'planejamento publicitario', 'agencia trade marketing', 'agencia de propaganda outdoor'],
    'agências de seo': ['agencia de seo', 'seo', 'otimizacao para buscadores', 'consultoria de seo', 'consultoria em seo', 'agencia seo', 'consultor de seo', 'especialista em seo', 'seo profissional', 'seo tecnico', 'seo on page', 'seo off page', 'seo local', 'seo internacional', 'seo google', 'agencia de marketing seo', 'agencia digital seo', 'auditoria de seo', 'analise de seo', 'estrategia de seo', 'seo para ecommerce', 'seo para e-commerce', 'seo wordpress', 'link building', 'agencia de link building', 'gestao de seo', 'posicionamento no google', 'posicionamento em buscadores', 'ranqueamento google', 'seo conteudo', 'consultoria de busca organica', 'trafego organico', 'sem e seo'],
    'agências de mídias sociais': ['social media', 'midias sociais', 'redes sociais', 'social media', 'gestao de redes sociais', 'gestão de redes sociais', 'social media marketing', 'agencia de social', 'agência de social', 'gestao social media', 'empresa de social media', 'administracao de redes sociais'],
    'agências de branding': ['branding', 'agencia de branding', 'agência de branding', 'agencia de marca', 'agência de marca', 'consultoria de branding', 'consultoria de marca', 'gestao de marca', 'gestão de marca', 'identidade visual', 'identidade de marca', 'criacao de marca', 'criação de marca', 'naming', 'rebranding', 'reposicionamento de marca', 'design de marca', 'design grafico', 'design gráfico', 'estrategia de marca', 'estratégia de marca', 'brand strategy', 'brand design', 'brand experience', 'manual de marca', 'manual da marca', 'marca registrada', 'logotipo', 'logomarca', 'criacao de logotipo', 'criação de logotipo', 'estudio de design', 'estúdio de design', 'agencia criativa', 'agência criativa', 'agencia de design', 'agência de design', 'estudio de branding', 'estúdio de branding', 'consultoria de identidade visual'],
    'agências de comunicação': ['agencia de comunicacao', 'agencias de comunicacao', 'comunicacao', 'assessoria de imprensa', 'assessorias de imprensa', 'assessoria de comunicacao', 'consultoria de comunicacao', 'agencia de comunicacao corporativa', 'agencia de comunicacao integrada', 'comunicacao integrada', 'comunicacao corporativa', 'comunicacao empresarial', 'comunicacao institucional', 'agencia full service comunicacao', 'agencia de relacoes publicas', 'relacoes publicas', 'rp agencia', 'agencia de pr', 'media relations', 'media training', 'gestao de crise comunicacao', 'agencia de comunicacao digital', 'agencia digital comunicacao', 'agencia de eventos comunicacao', 'agencia de conteudo comunicacao', 'consultoria estrategica comunicacao', 'planejamento de comunicacao', 'agencia hibrida comunicacao', 'agencia de marketing e comunicacao', 'agencia de propaganda e comunicacao', 'agencia 360 comunicacao'],
    'agências de relações públicas': ['relacoes publicas', 'rp', 'assessoria de comunicacao', 'assessoria de imprensa', 'pr agency', 'comunicacao corporativa', 'comunicação corporativa'],
    'estúdios de design': ['estudio de design', 'estudios de design', 'studio de design', 'design grafico', 'designer grafico', 'designer', 'designers', 'agencia de design', 'agencia de design grafico', 'estudio criativo', 'estudios criativos', 'studio criativo', 'design de marca', 'identidade visual', 'criacao de identidade visual', 'design de logotipo', 'criacao de logos', 'estudio de branding', 'design e branding', 'design editorial', 'design de embalagens', 'design de produtos', 'design ux', 'design ui', 'design de interface', 'design para midia digital', 'estudio de ilustracao', 'design e ilustracao', 'estudio de motion design', 'motion design studio', 'design para impressao', 'design 3d studio', 'design grafico personalizado'],
    'produtoras de conteúdo': ['produtora de conteudo', 'produtora de conteúdo', 'producao de conteudo', 'produção de conteúdo', 'produtora audiovisual', 'producao audiovisual', 'produção audiovisual', 'audiovisual', 'producao de video', 'produção de vídeo', 'produtora de video', 'produtora de vídeo', 'videomaker', 'video maker', 'studio de video', 'estúdio de vídeo', 'studio audiovisual', 'estúdio audiovisual', 'casa de producao', 'casa de produção', 'produtora cinematografica', 'produtora cinematográfica', 'filmagem corporativa', 'producao publicitaria', 'produção publicitária', 'produtora publicitaria', 'produtora publicitária', 'edicao de video', 'edição de vídeo', 'motion graphics', 'animacao', 'animação', 'studio de animacao', 'estúdio de animação', 'producao para youtube', 'produção para youtube', 'produtora digital', 'producao de podcast', 'produção de podcast', 'estudio de podcast', 'estúdio de podcast', 'content house', 'content studio', 'agencia de conteudo', 'agência de conteúdo'],

    // ===== RH =====
    'empresas de rh e terceirização': ['recursos humanos', 'rh', 'terceirizacao', 'terceirização', 'trabalho temporario', 'trabalho temporário', 'empresa de recursos humanos', 'consultoria em rh', 'consultoria de rh', 'consultoria em recursos humanos', 'agência de empregos', 'agencia de empregos', 'agência de recrutamento', 'agencia de recrutamento', 'recrutamento e seleção', 'recrutamento e selecao', 'r&s', 'headhunter', 'head hunter', 'caça talentos', 'caca talentos', 'outsourcing de pessoas', 'outsourcing de mão de obra', 'terceirização de mão de obra', 'terceirizacao de mao de obra', 'terceirização de serviços', 'terceirizacao de servicos', 'terceirização de limpeza', 'terceirização de portaria', 'terceirização de zeladoria', 'gestão terceirizada', 'gestao terceirizada', 'departamento pessoal terceirizado', 'dp terceirizado', 'folha de pagamento terceirizada', 'serviços compartilhados rh', 'bpo de rh', 'bpo rh', 'bpo recursos humanos', 'consultoria em desenvolvimento humano', 'gestão de talentos', 'people analytics consultoria', 'gestão de pessoas terceirizada'],
    'agências de recrutamento': ['recrutamento', 'agencia de recrutamento', 'agência de recrutamento', 'agencia de empregos', 'agência de empregos', 'agencia de rh', 'agência de rh', 'agencia de recursos humanos', 'agência de recursos humanos', 'recrutamento e selecao', 'recrutamento e seleção', 'selecao de pessoal', 'seleção de pessoal', 'consultoria em rh', 'consultoria de rh', 'consultoria em recursos humanos', 'headhunter', 'head hunter', 'caca talentos', 'caça talentos', 'rh terceirizado', 'rh externo', 'gestao de pessoas', 'gestão de pessoas', 'people consulting', 'staffing', 'agencia de empregos temporarios', 'agência de empregos temporários', 'trabalho temporario', 'trabalho temporário', 'consultoria de carreira', 'recolocacao profissional', 'recolocação profissional', 'outplacement', 'outsourcing rh', 'bpo de rh', 'avaliacao de talentos', 'avaliação de talentos', 'banco de talentos', 'consultoria em treinamento', 'recrutamento executivo'],
    'empresas de treinamento corporativo': ['treinamento corporativo', 'treinamentos corporativos', 'capacitacao', 'capacitação', 'treinamento empresarial', 'treinamentos empresariais', 'consultoria em treinamento', 'desenvolvimento corporativo', 'desenvolvimento humano', 'desenvolvimento de líderes', 'desenvolvimento de lideres', 'liderança corporativa', 'lideranca corporativa', 'treinamento de liderança', 'treinamento de lideranca', 'treinamento comportamental', 'treinamento técnico empresarial', 'treinamento tecnico empresarial', 'treinamento de equipes', 'team building', 'team-building', 'treinamento outdoor', 'palestras corporativas', 'palestrante corporativo', 'workshops corporativos', 'workshop empresarial', 'cursos in company', 'in company', 'in-company', 'curso in-company', 'cursos para empresas', 'treinamento de vendas', 'treinamento comercial', 'treinamento de atendimento', 'treinamento sst', 'treinamento nr', 'treinamentos nr', 'treinamento nr 35', 'treinamento nr 10', 'treinamento nr 33', 'treinamento de segurança do trabalho', 'gestão da aprendizagem', 'gestão de t&d', 'gestao de t&d', 'universidade corporativa'],
    // ===== SEGURANÇA E LIMPEZA =====
    'empresas de segurança': ['empresa de seguranca', 'empresa de segurança', 'vigilancia', 'vigilância', 'seguranca patrimonial', 'segurança patrimonial', 'segurança privada', 'seguranca privada', 'empresa de vigilância', 'empresa de vigilancia', 'serviços de segurança', 'servicos de seguranca', 'segurança armada', 'seguranca armada', 'segurança desarmada', 'seguranca desarmada', 'vigilante', 'vigilantes', 'agente de portaria', 'porteiro empresa', 'agente de segurança', 'segurança 24h', 'segurança 24 horas', 'monitoramento patrimonial', 'segurança eletrônica', 'segurança eletronica', 'segurança empresarial', 'seguranca empresarial', 'segurança industrial', 'segurança hospitalar', 'segurança bancária', 'segurança bancaria', 'segurança escolar', 'escolta armada', 'escolta de cargas', 'escolta de valores', 'transporte de valores', 'tcv', 'segurança de eventos', 'seguranca de eventos', 'segurança pessoal vip', 'segurança pessoal', 'guarda patrimonial', 'controle de acesso e segurança', 'plantão de segurança', 'plantao de seguranca'],
    'empresas de limpeza': ['limpeza', 'empresa de limpeza', 'empresas de limpeza', 'limpeza profissional', 'limpeza comercial', 'limpeza industrial', 'limpeza condominial', 'limpeza pos obra', 'limpeza pós obra', 'limpeza pesada', 'limpeza terceirizada', 'conservacao e limpeza', 'conservação e limpeza', 'servicos de limpeza', 'serviços de limpeza', 'prestadora de servicos de limpeza', 'prestadora de serviços de limpeza', 'higienizacao de estofados', 'higienização de estofados', 'limpeza de carpetes', 'limpeza de sofas', 'limpeza de sofás', 'limpeza de vidros', 'limpeza de fachadas', 'limpeza de caixa dagua', 'limpeza de caixa d agua', 'limpeza de caixa d\'água', 'limpeza de piscinas', 'limpeza de escritorios', 'limpeza de escritórios', 'mao de obra para limpeza', 'mão de obra para limpeza', 'asseio e conservacao', 'asseio e conservação', 'terceirizacao de limpeza', 'terceirização de limpeza', 'limpeza hospitalar', 'limpeza de obras', 'faxina profissional', 'gerenciamento de limpeza', 'limpeza predial', 'limpeza corporativa', 'cleaning company', 'clean service', 'servicos gerais limpeza', 'serviços gerais limpeza', 'equipe de limpeza', 'limpadora profissional', 'conservadora e limpadora', 'higienizacao profissional', 'prestadora de limpeza', 'limpeza profissional empresa', 'facilities limpeza', 'empresa de facilities'],
    'dedetizadoras': ['dedetizadora', 'dedetizadoras', 'dedetizacao', 'dedetização', 'controle de pragas', 'controle de pragas urbanas', 'desinsetizacao', 'desinsetização', 'desratizacao', 'desratização', 'descupinizacao', 'descupinização', 'controle de cupins', 'controle de baratas', 'controle de roedores', 'controle de ratos', 'controle de formigas', 'controle de pulgas', 'controle de carrapatos', 'controle de mosquitos', 'controle do aedes', 'limpeza de caixa dagua', 'limpeza de caixa d\u0027água', 'desinfeccao', 'desinfecção', 'sanitizacao', 'sanitização', 'sanitizacao ambiental', 'higienizacao ambiental', 'higienização ambiental', 'fumigacao', 'fumigação', 'expurgo', 'controle integrado de pragas', 'mip', 'manejo integrado de pragas', 'empresa de dedetizacao', 'empresa de dedetização', 'servico de dedetizacao', 'serviço de dedetização', 'dedetizacao residencial', 'dedetização residencial', 'dedetizacao comercial', 'dedetização comercial', 'dedetizacao industrial', 'dedetização industrial'],

    // ===== AR CONDICIONADO =====
    'empresas de ar condicionado': ['ar condicionado', 'ar-condicionado', 'climatizacao', 'climatização', 'split ar condicionado', 'instalacao de ar condicionado', 'instalação de ar condicionado', 'manutencao de ar condicionado', 'manutenção de ar condicionado', 'limpeza de ar condicionado', 'higienizacao de ar condicionado', 'higienização de ar condicionado', 'recarga de gas ar condicionado', 'recarga de gás ar condicionado', 'instalacao split', 'instalação split', 'manutencao split', 'manutenção split', 'split inverter instalacao', 'piso teto ar condicionado', 'cassete ar condicionado', 'multi split', 'sistema vrf', 'vrf ar condicionado', 'central de ar condicionado', 'ar condicionado central', 'ar condicionado residencial', 'ar condicionado comercial', 'ar condicionado empresarial', 'fan coil', 'self contained', 'janela ar condicionado', 'projeto ar condicionado', 'engenharia ar condicionado', 'pmoc ar condicionado', 'plano de manutencao ar condicionado', 'tecnico ar condicionado', 'técnico ar condicionado', 'assistencia tecnica ar condicionado', 'assistência técnica ar condicionado', 'venda de ar condicionado'],

    // ===== EVENTOS =====
    'agência de eventos': ['eventos', 'agencia de eventos', 'organizadora de eventos', 'produtora de eventos', 'buffet e eventos', 'eventos corporativos empresa', 'empresa de eventos', 'promotora de eventos', 'gestora de eventos', 'producao de eventos', 'produção de eventos', 'produtora de eventos corporativos', 'empresa organizadora de eventos', 'eventos empresa'],
    'buffets de festas': ['buffet', 'buffet de festas', 'buffet infantil', 'espaco para eventos', 'salao de festas', 'buffet eventos', 'espaco infantil', 'espaço infantil', 'casa de festas buffet', 'buffet casamento', 'buffet corporativo', 'espaco de eventos', 'espaço de eventos', 'espaco para festas buffet', 'festa e buffet', 'buffet para aniversario', 'buffet para casamento'],
    'casas de festas': ['festas', 'casa de festas', 'salao de festas', 'espaco para eventos', 'espaco de festas', 'espaço de festas', 'chacara de festas', 'chácara de festas', 'sitio de festas', 'sítio de festas', 'espaco evento', 'espaço evento', 'local para festas', 'espaco para aniversario', 'espaço para aniversário'],
    'empresas de locação de materiais para eventos': ['locacao', 'locacao de materiais', 'mesas e cadeiras', 'toalhas para eventos', 'locacao de mesas', 'locação de mesas', 'aluguel de cadeiras', 'locacao de tendas', 'locação de tendas', 'aluguel para festas', 'aluguel de equipamentos para festas', 'locacao de tendas e cadeiras', 'aluguel de estruturas para eventos'],
    'lojas de artigos para festas': ['artigos para festas', 'festas', 'decoracao de festas', 'decoração de festas', 'casa de festas loja', 'mundo das festas', 'rei das festas', 'império das festas', 'loja de festas', 'casa de balões', 'casa de baloes', 'baloes loja', 'balões loja', 'baloes personalizados', 'descartáveis para festas', 'descartaveis para festas', 'pratos descartáveis loja', 'copos descartáveis loja', 'lembrancinhas', 'lembrancinhas para festas', 'casa das lembrancinhas', 'casa de doces para festas', 'doces para festas loja', 'fantasias loja', 'casa das fantasias', 'casa do papel decorativo', 'papel de festa', 'velas para festa', 'velas e enfeites', 'enfeites de festa', 'painéis de festa', 'paineis de festa', 'casa do aniversário', 'cha de bebe loja', 'chá de bebê loja', 'kit festa loja', 'aluguel para festas loja'],
    // ===== TABACARIAS =====
    'tabacarias': ['tabacaria', 'tabaco', 'charutos', 'cachimbos', 'casa do charuto', 'mundo do charuto', 'rei do charuto', 'império do charuto', 'tabacaria premium', 'tabacaria fina', 'casa do fumo', 'casa do tabaco', 'cigarros loja', 'tabacaria e cigarros', 'casa do cachimbo', 'cachimbo de água', 'narguile', 'narguilé', 'casa do narguilé', 'narguilé loja', 'shisha', 'shisha shop', 'tabaco para narguilé', 'essencias de narguile', 'essências de narguilé', 'casa das essências', 'cigarros eletrônicos loja', 'vape loja', 'vape shop', 'casa do vape', 'pod vape loja', 'tabacaria e acessórios', 'isqueiros loja', 'casa do isqueiro', 'humidor charuto', 'tabacaria importados', 'tabacaria gourmet'],
    // ===== LOJAS DIVERSAS =====
    'papelarias': ['papelaria', 'papelarias', 'livraria', 'material escolar', 'material de escritorio', 'material de escritório', 'loja de papelaria', 'casa do papel', 'papel e papelaria', 'papelaria escolar', 'papelaria infantil', 'papelaria criativa', 'papelaria personalizada', 'papelaria fina', 'papelaria gourmet', 'papelaria e presentes', 'papelaria e brinquedos', 'cartorio papelaria', 'cartório papelaria', 'papelaria comercial', 'papelaria empresarial', 'papelaria e copiadora', 'copiadora e papelaria', 'graficas e papelaria', 'gráficas e papelaria', 'papelaria online', 'papelaria delivery', 'papelaria 24h', 'super papelaria', 'mega papelaria', 'rede de papelarias'],
    'livrarias': ['livraria', 'livros', 'livro', 'casa do livro', 'mundo dos livros', 'rei dos livros', 'império dos livros', 'casa da leitura', 'livraria premium', 'livraria infantil', 'livraria evangélica', 'livraria evangelica', 'livraria católica', 'livraria catolica', 'livraria religiosa', 'livraria gospel', 'livraria universitária', 'livraria universitaria', 'livraria técnica', 'livraria tecnica', 'livros usados', 'sebo', 'sebo de livros', 'casa do sebo', 'livros novos', 'livros importados', 'livraria saraiva', 'livraria cultura', 'livraria leitura', 'livraria do shopping', 'casa de livros e papelaria', 'livraria e papelaria', 'literatura loja', 'casa da literatura', 'livraria boutique', 'livraria fina', 'livros e revistas loja'],
    'lojas de brinquedos': ['brinquedos', 'brinquedo', 'loja de brinquedos', 'casa dos brinquedos', 'mundo dos brinquedos', 'rei dos brinquedos', 'império dos brinquedos', 'casa do brinquedo', 'brinquedos infantis', 'brinquedos educativos', 'brinquedos pedagógicos', 'brinquedos pedagogicos', 'casa dos brinquedos educativos', 'brinquedos para bebês', 'brinquedos para bebes', 'brinquedos premium', 'brinquedos importados', 'casa dos importados brinquedos', 'brinquedoteca loja', 'lego loja', 'casa do lego', 'casa da boneca', 'bonecas loja', 'casa do carrinho', 'carrinhos loja', 'pelúcias loja', 'pelucias loja', 'casa das pelúcias', 'kits de brinquedos', 'jogos infantis loja', 'casa de jogos infantis', 'brinquedos de madeira', 'brinquedos para meninas', 'brinquedos para meninos', 'brinquedos colecionáveis', 'casa dos colecionáveis brinquedos', 'tio do brinquedo'],
    'lojas de games e videogames': ['games', 'videogames', 'gamer', 'video game', 'video games', 'casa do game', 'mundo dos games', 'rei dos games', 'império dos games', 'loja de games', 'loja de videogames', 'game shop', 'gaming shop', 'casa do gamer', 'mundo gamer', 'gamer store', 'video game shop', 'playstation loja', 'xbox loja', 'nintendo loja', 'switch loja', 'casa do playstation', 'casa do xbox', 'casa do nintendo', 'jogos para playstation', 'jogos para xbox', 'jogos para pc loja', 'controle de videogame', 'casa do controle gamer', 'cadeira gamer loja', 'periféricos gamer', 'perifericos gamer', 'headset gamer loja', 'mouse gamer loja', 'teclado gamer loja', 'monitor gamer loja', 'placa de video gamer', 'console retro loja', 'casa dos consoles', 'troca de games', 'compra venda games'],
    'lojas de artigos para bebê': ['bebe', 'enxoval', 'artigos para bebe', 'loja de bebe', 'enxoval de bebe', 'baby shop', 'bebe store', 'bebê store', 'mundo do bebe', 'mundo do bebê', 'boutique de bebe', 'boutique de bebê', 'loja para recem-nascido', 'loja para recém-nascido', 'casa do bebe', 'casa do bebê'],
    'lojas de conveniência': ['loja de conveniencia', 'lojas de conveniencia', 'conveniencia 24 horas', 'minimercado de posto', 'select conveniencia', 'am pm', 'amigao conveniencia', 'shell select', 'br mania', 'spacepool conveniencia', 'mercearia 24h', 'minimercado 24 horas', 'conveniencia em posto', 'conveniencia de posto', 'mini conveniencia', 'conveniencia em farmacia', 'mini market', 'minimarket', 'mercadinho de conveniencia', 'lojas mini market', 'lojas de bairro 24h', 'mini box conveniencia', 'box conveniencia', 'conveniencia gourmet', 'conveniencia premium', 'pit stop conveniencia', 'lanche e conveniencia', 'conveniencia urbana', 'conveniencia self service', 'mercadinho 24h', 'conveniencia rapida', 'conveniencia local'],
    'lojas de variedades': ['loja de variedades', 'lojas de variedades', 'loja de 1.99', '1 99', 'loja de 1,99', 'loja de 5 reais', 'loja de 10 reais', 'magazine de variedades', 'bazar de variedades', 'bazar', 'loja popular', 'loja de utilidades', 'loja de presentes', 'loja de utilidades domesticas', 'loja de utilidades domésticas', 'loja popular de variedades', 'loja preco baixo', 'loja preço baixo', 'loja de papelaria e variedades', 'loja oriental de variedades', 'loja de produtos importados', 'loja chinesa de variedades', 'armarinho', 'armarinhos', 'loja popular do bairro', 'rede de variedades', 'franquia variedades', 'magazinen variedades', 'depósito de variedades', 'distribuidora de variedades', 'loja de produtos diversos', 'loja de produtos para casa', 'loja barateira', 'loja achados', 'loja de tudo', 'loja de quase tudo', 'loja a granel variedades', 'loja sortida', 'loja de utensilios diversos', 'loja popular utilidades', 'loja com mais de mil itens'],
    'lojas de presentes de alto padrão': ['presentes finos', 'presentes de luxo', 'gifts', 'presentes premium', 'casa de presentes', 'mundo dos presentes', 'rei dos presentes', 'império dos presentes', 'loja de presentes', 'casa do presente', 'gift shop', 'gift store', 'casa boutique presentes', 'boutique de presentes', 'presentes corporativos', 'presentes corporativos loja', 'presentes empresariais', 'casa de presentes corporativos', 'presentes para executivos', 'presentes personalizados', 'presentes únicos', 'presentes unicos', 'presentes importados', 'casa de importados presentes', 'casa de cristais presentes', 'cristais e porcelanas', 'casa de porcelanas', 'casa do cristal', 'presentes em prata', 'casa de joias presentes', 'presentes de casamento', 'casa de presentes de casamento', 'lista de casamento', 'lista de noivado', 'lista de presentes', 'presentes premium importados', 'presentes selecionados'],
    'lojas de bicicleta': ['bicicleta', 'bike', 'ciclismo', 'bike shop', 'bicicletaria', 'casa da bike', 'mundo da bike', 'rei da bike', 'império da bike', 'loja de bicicletas', 'casa da bicicleta', 'bicicletas e acessórios', 'bicicletas e acessorios', 'bike center', 'oficina de bicicletas', 'oficina bike', 'reparo de bicicletas', 'manutenção de bicicletas', 'bike speed', 'speed bike', 'bike mtb', 'mountain bike loja', 'bicicleta speed', 'bicicleta mtb', 'bicicleta infantil loja', 'bicicleta elétrica', 'bicicleta eletrica', 'bike eletrica', 'bike elétrica', 'casa do ciclista', 'mundo do ciclista', 'casa do mtb', 'capacete de bike loja', 'acessórios para bike', 'acessorios para bike', 'pedais loja', 'pneus de bicicleta', 'roupa de ciclismo loja', 'bike fitting'],
    'lojas de veículos elétricos': ['eletricos', 'veiculos eletricos', 'patinete eletrico', 'bicicleta eletrica', 'patinete eletrico loja', 'bicicleta eletrica loja', 'mobilidade eletrica', 'mobilidade elétrica', 'bike eletrica', 'scooter eletrica loja', 'mobilidade urbana loja', 'loja de eletromobilidade'],
    'lojas de epi': ['epi', 'equipamento de protecao', 'equipamento de proteção', 'seguranca do trabalho', 'segurança do trabalho', 'loja de epi', 'casa do epi', 'mundo do epi', 'rei do epi', 'império do epi', 'epis loja', 'casa dos epis', 'epi e segurança do trabalho', 'epi industrial', 'epi para construção', 'epi para construcao', 'casa de segurança do trabalho', 'capacete loja', 'casa do capacete', 'capacete de segurança', 'óculos de proteção loja', 'oculos de protecao loja', 'luvas de segurança', 'luvas de seguranca', 'botas de segurança', 'botas de seguranca', 'protetor auricular loja', 'mascara n95 loja', 'máscara n95 loja', 'mascara descartavel loja', 'casa das luvas', 'casa do uniforme profissional', 'uniforme profissional loja', 'cinto de segurança industrial', 'protetores faciais', 'sinalização de segurança loja', 'extintores loja', 'epi nr 35'],
    'lojas de sinalização': ['sinalizacao', 'sinalização', 'placas', 'comunicacao visual', 'comunicação visual', 'loja de sinalização', 'casa da sinalização', 'mundo da sinalização', 'rei da sinalização', 'império da sinalização', 'placas de sinalização', 'placas indicativas', 'placas de identificação', 'placas de obra', 'placa de obra', 'sinalização viária', 'sinalização viaria', 'sinalização de trânsito', 'sinalização de transito', 'sinalização industrial', 'sinalização de segurança', 'sinalização nr 26', 'sinalização nr-26', 'fitas zebradas', 'cones de sinalização', 'casa dos cones', 'cavaletes de sinalização', 'placas em acm', 'placas acm', 'placas em acrilico', 'letreiros loja', 'letreiros luminosos', 'fachadas e letreiros', 'plotagem loja', 'plotagem em vinil', 'recortes em vinil', 'adesivos personalizados loja', 'banners loja', 'casa de comunicação visual', 'totens promocionais loja'],
    'artigos de caça, pesca e camping': ['caca e pesca', 'caça e pesca', 'camping', 'pesca esportiva', 'artigos de pesca', 'loja de pesca', 'casa do pescador', 'pesca e camping', 'artigos esportivos pesca', 'pesca amadora', 'pesca profissional', 'iscas e anzóis', 'iscas e anzois', 'varas de pesca', 'molinetes', 'carretilhas', 'kit pesca', 'casa de camping', 'loja de camping', 'artigos para camping', 'barracas de camping', 'fogareiro camping', 'lanternas camping', 'sleeping bag', 'mochilao trilha', 'mochilão trilha', 'trekking', 'aventura outdoor', 'casa do caçador', 'artigos de caca', 'artigos de caça', 'arcos e flechas', 'munição', 'municao', 'embarcacoes para pesca', 'embarcações para pesca', 'pescador', 'pescaria', 'pesca', 'anzol', 'isca', 'iscas', 'linha de pesca', 'caiaque pesca', 'barco pesca', 'motor de popa', 'nautica', 'náutica', 'mergulho', 'carabina', 'espingarda', 'armeiro', 'armamento', 'tiro esportivo', 'stand de tiro', 'coldre', 'cutelaria', 'canivete', 'faca de caça', 'facas taticas', 'facas táticas', 'sobrevivencia', 'sobrevivência', 'bushcraft', 'outdoor', 'trilha', 'montanhismo', 'rapel', 'escalada outdoor', 'loja de caca e pesca', 'loja de caça e pesca', 'caca pesca camping', 'caça pesca camping', 'nautika', 'nautica pesca', 'náutica pesca', 'casa de pesca', 'mundo da pesca', 'ponto da pesca', 'acampamento', 'barraca', 'lanterna tatica', 'lanterna tática', 'binóculo', 'binoculo', 'luneta', 'mira telescopica', 'mira telescópica', 'equipamento de pesca', 'material de pesca', 'artigos nauticos', 'artigos náuticos', 'loja nautica', 'loja náutica', 'casa de camping', 'pet e pesca', 'agropecuaria pesca', 'agropecuária pesca', 'redes de pesca', 'tarrafas', 'chumbo pesca', 'boia de pesca', 'bóia de pesca', 'armas e municoes', 'armas e munições', 'loja de armas', 'comercio de armas', 'comércio de armas', 'casa de armas', 'armaria', 'rifle', 'revolver', 'revólver', 'pistola', 'shotgun', 'calibre', 'airsoft', 'paintball', 'selaria', 'artigos de selaria', 'artigos country', 'loja country', 'casa country', 'artigos rurais', 'esportivo', 'artigos esportivos', 'loja de esportes', 'casa de esportes', 'artigos de aventura', 'aventura', 'loja aventura', 'mundo aventura', 'casa da aventura', 'equipamentos de aventura', 'equipamentos esportivos', 'artigos militares', 'loja militar', 'militar', 'loja tatica', 'loja tática', 'tatico', 'tático', 'artigos taticos', 'artigos táticos', 'equipamento tatico', 'equipamento tático', 'survival', 'caiaque', 'kayak', 'caiaqueiros', 'stand up paddle', 'sup', 'jet ski', 'lancha', 'barco', 'embarcacao', 'embarcação', 'marina', 'marinharia', 'loja de barcos', 'pecas nauticas', 'peças náuticas', 'motor nautico', 'motor náutico', 'motor barco', 'trailer nautico', 'trailer náutico', 'equipamento nautico', 'equipamento náutico', 'acessorios nauticos', 'acessórios náuticos', 'chumbada', 'ancora', 'âncora', 'salva vidas', 'colete salva-vidas', 'coletes', 'botas taticas', 'botas táticas', 'roupas taticas', 'roupas táticas', 'camuflado', 'camuflagem', 'ghillie', 'mochila tatica', 'mochila tática', 'mochila militar', 'faca', 'facas', 'facao', 'facão', 'machado', 'machadinha', 'foice', 'loja de cutelaria', 'casa de cutelaria', 'canivetes', 'multiferramenta', 'multi ferramenta', 'leatherman', 'victorinox', 'gerber', 'pesca submarina', 'arbalete', 'arpao', 'arpão', 'neoprene', 'cilindro mergulho', 'regulador mergulho', 'mascara mergulho', 'máscara mergulho', 'snorkel', 'barbatana', 'nadadeira', 'speedo pesca', 'shimano', 'marine sports', 'intruder', 'pesque pague', 'pesque e pague', 'pesqueiro', 'clube de pesca', 'colonia de pescadores', 'colônia de pescadores', 'associacao de pesca', 'associação de pesca', 'federacao de pesca', 'federação de pesca', 'vara de pesca', 'vara telescopica', 'vara telescópica', 'carretilha de pesca', 'molinete de pesca', 'fly fishing', 'fly tying', 'mosca artificial', 'isca artificial', 'isca viva', 'minhoca', 'camarao', 'camarão', 'corrupto', 'massa de pesca', 'engodo', 'ceva', 'cevadeira', 'chicote de pesca', 'anzol circle', 'anzol encastoado', 'girador', 'snap', 'presilha', 'fluorcarbono', 'fluorcarbon', 'multifilamento', 'monofilamento', 'nylon pesca', 'braid', 'trançado', 'trancado', 'leader', 'empate', 'destorcedor', 'alicate de pesca', 'alicate boga', 'grip de pesca', 'passaguia', 'puçá', 'puca', 'samburá', 'sambura', 'cooler de pesca', 'caixa de pesca', 'bolsa de pesca', 'mochila de pesca', 'cadeira de pesca', 'banqueta de pesca', 'suporte de vara', 'porta varas', 'viveiro de iscas', 'oxigenador', 'aerador', 'balança de pesca', 'sonar de pesca', 'motor eletrico', 'motor elétrico', 'motor trolling', 'reboque nautico', 'reboque náutico', 'tinta nautica', 'tinta náutica', 'antifouling'],
    // 'loja de caça e pesca' coberta por 'artigos de caça, pesca e camping'
    // 'lojas de artigos para piscina' já definido acima
    // 'lojas de revestimentos' já definido acima

    // ===== E-COMMERCE =====
    'e-commerce': ['e-commerce', 'ecommerce', 'loja virtual', 'loja online', 'comercio eletronico', 'comércio eletrônico', 'venda online', 'vendas online', 'marketplace', 'e-shop', 'eshop', 'loja na internet', 'comercio digital', 'comércio digital', 'tienda online', 'online shop', 'loja eletronica', 'loja eletrônica', 'venda pela internet', 'site de vendas', 'plataforma de vendas online', 'dropshipping', 'fulfillment ecommerce', 'loja virtual b2b', 'loja virtual b2c', 'venda em marketplace', 'mercado livre seller', 'shopee seller', 'amazon seller', 'tray loja virtual', 'nuvem shop seller', 'vtex seller', 'loja shopify', 'magento loja', 'woocommerce loja'],
    'e-commerces de peças automotivas': ['ecommerce autopecas', 'ecommerce autopeças', 'pecas automotivas online', 'peças automotivas online', 'loja virtual autopecas', 'loja virtual autopeças', 'autopecas online', 'autopeças online', 'pecas automotivas e-commerce', 'venda de pecas online', 'venda de peças online', 'loja online de pecas', 'pecas para carro online', 'peças para carro online', 'pecas para moto online', 'peças para moto online', 'loja virtual de pecas pesadas', 'autocenter online', 'pecas e acessorios online', 'peças e acessórios online', 'site de autopecas', 'site de autopeças', 'pecas originais online', 'peças originais online', 'pecas multimarcas online', 'pecas para caminhao online', 'peças para caminhão online', 'loja online auto pecas', 'autoshop online', 'pecas express online', 'autopecas ecommerce store', 'marketplace de pecas', 'loja online autopecas completa', 'pecas de carro online store', 'autopecas loja virtual', 'ecommerce de autopecas e acessorios'],
    'e-commerces de utilidades domésticas': ['ecommerce utilidades', 'utilidades domesticas online', 'utilidades domésticas online', 'loja virtual utilidades', 'utensilios domesticos online', 'utensílios domésticos online', 'loja online utilidades', 'utilidades para casa online', 'cama mesa banho online', 'utensilios de cozinha online', 'utensílios de cozinha online', 'casa e cozinha online', 'organizadores online', 'panelaria online', 'loja virtual cama mesa banho', 'utilidades em geral online', 'magazine online utilidades', 'site de utilidades domesticas', 'site de utilidades domésticas', 'lar e cozinha online', 'casa pratica online', 'casa prática online', 'enxoval online', 'achadinhos para casa online', 'utilidades importadas online', 'mundo do lar online', 'loja online para casa', 'utilidades online store', 'ecommerce casa e cozinha', 'loja virtual de casa', 'utilidades para casa loja virtual', 'casa e decoracao online store', 'utilidades online loja'],
    'e-commerces de perfumaria e casa': ['ecommerce perfumaria', 'perfumes online', 'loja online perfumaria', 'perfumaria ecommerce', 'casa e perfumes online', 'casa e perfumes loja online', 'perfumaria loja virtual'],
    'e-commerces de sabonetes': ['ecommerce sabonetes', 'sabonetes artesanais', 'sabonetes online store', 'loja virtual sabonetes', 'sabonetes naturais online', 'sabonetes artesanais loja virtual', 'cosmeticos artesanais online'],
    'e-commerces de presentes finos': ['ecommerce presentes', 'presentes online', 'loja virtual presentes', 'presentes finos online', 'gifts online store', 'presentes de luxo online', 'gifts loja virtual'],
    'e-commerces de máquinas e ferramentas elétricas': [
      'ferramentas eletricas', 'ferramentas elétricas', 'maquinas e ferramentas', 'máquinas e ferramentas',
      'comercio de ferramentas', 'comércio de ferramentas', 'loja de ferramentas',
      'ferramentas em geral', 'ferramentas gerais', 'ferramentaria',
      'furadeira', 'parafusadeira', 'lixadeira', 'esmerilhadeira', 'serra eletrica', 'serra elétrica',
      'ferramentas industriais', 'ferramentas profissionais', 'distribuidora de ferramentas',
      'ferramentas e ferragens', 'ferragens e ferramentas',
      'ecommerce ferramentas', 'ferramentas online', 'loja virtual ferramentas', 'loja online ferramentas',
    ],
    'e-commerces de máquinas e ferramentas a combustão': [
      'motosserra', 'roçadeira', 'rocadeira', 'roçadeiras', 'rocadeiras',
      'maquinas a combustao', 'máquinas a combustão', 'equipamentos a combustao',
      'cortador de grama', 'cortadores de grama', 'aparador de grama',
      'soprador', 'sopradores', 'motopoda', 'motobomba', 'motocultivador',
      'gerador', 'geradores', 'grupo gerador', 'grupos geradores',
      'maquinas agricolas', 'máquinas agrícolas', 'equipamentos agricolas', 'equipamentos florestais',
      'maquinas e equipamentos', 'comercio de maquinas', 'comércio de máquinas',
      'ferramentas a gasolina', 'equipamentos a gasolina',
      'ecommerce motosserra', 'motosserra online', 'roçadeira online',
    ],

    // ===== IMPORTAÇÃO E EXPORTAÇÃO =====
    'importadoras': ['importadora', 'importadoras', 'importacao', 'importação', 'empresa importadora', 'comercio importacao', 'comércio importação', 'produtos importados', 'distribuidora de importados', 'loja de importados', 'casa de importados', 'importados em geral', 'trading', 'trading import', 'importadora e distribuidora', 'importadora atacadista', 'representante de importados', 'importacao direta', 'importação direta', 'comex importacao', 'comex importação', 'agente de importacao', 'agente de importação', 'consultoria em importacao', 'consultoria em importação', 'importadora chinesa', 'importadora de eletronicos', 'importadora de eletrônicos', 'importadora de bebidas', 'importadora de cosmeticos', 'importadora de cosméticos', 'importadora de brinquedos', 'importadora de pecas', 'importadora de peças', 'importadora de equipamentos', 'importadora de maquinas', 'importadora de máquinas', 'importadora de produtos asiaticos', 'importadora de produtos asiáticos', 'importadora de vinhos'],
    'exportadoras': ['exportadora', 'exportadoras', 'exportacao', 'exportação', 'empresa exportadora', 'exportador', 'exportadores', 'comercio exterior', 'comércio exterior', 'comex', 'comex exportacao', 'comex exportação', 'consultoria em exportacao', 'consultoria em exportação', 'agente de exportacao', 'agente de exportação', 'exportadora de cafe', 'exportadora de café', 'exportadora de carne', 'exportadora de soja', 'exportadora de frutas', 'exportadora de frutas frescas', 'exportadora de frango', 'exportadora de couro', 'exportadora de minerios', 'exportadora de minérios', 'exportadora de madeira', 'exportadora de pescados', 'exportadora de produtos agricolas', 'exportadora de produtos agrícolas', 'exportadora de calcados', 'exportadora de calçados', 'exportadora de moveis', 'exportadora de móveis', 'trading exportacao', 'trading exportação', 'empresa de exportacao', 'empresa de exportação', 'comercio internacional empresa', 'comércio internacional empresa', 'exportacao direta', 'exportação direta'],
    'despachantes aduaneiros': ['despachante aduaneiro', 'despachantes aduaneiros', 'despacho aduaneiro', 'desembaraco aduaneiro', 'desembaraço aduaneiro', 'desembaraco', 'desembaraço', 'despachante de comex', 'despachante de comércio exterior', 'agente aduaneiro', 'agente de aduana', 'agente de carga', 'agente de cargas', 'agente de cargas internacional', 'logistica internacional', 'logística internacional', 'comissaria de despachos', 'comissária de despachos', 'siscomex', 'siscomex despachante', 'classificacao fiscal', 'classificação fiscal', 'classificacao ncm', 'classificação ncm', 'consultoria aduaneira', 'consultoria de aduana', 'consultoria em comercio exterior', 'consultoria em comércio exterior', 'frete internacional', 'agenciamento de cargas', 'drawback', 'tributacao aduaneira', 'tributação aduaneira', 'recinto alfandegado', 'porto seco', 'eadi', 'redex', 'despacho de importacao', 'despacho de importação', 'despacho de exportacao', 'despacho de exportação'],
    'empresas de comércio exterior': ['comercio exterior', 'comércio exterior', 'importacao', 'importação', 'exportacao', 'exportação', 'comex', 'consultoria comex', 'consultoria em comércio exterior', 'consultoria em comercio exterior', 'trading company', 'trading companies', 'empresa importadora exportadora', 'importadora', 'exportadora', 'agente de cargas', 'agente de carga internacional', 'despachante aduaneiro', 'despacho aduaneiro', 'despacho aduaneiro empresa', 'desembaraço aduaneiro', 'desembaraco aduaneiro', 'logística internacional', 'logistica internacional', 'frete internacional', 'frete maritimo', 'frete aéreo', 'frete aereo', 'frete maritimo internacional', 'agenciamento de cargas', 'noia agente', 'agência marítima', 'agencia maritima', 'consultoria de exportação', 'consultoria de exportacao', 'consultoria de importação', 'classificação fiscal', 'classificacao fiscal', 'ncm consultoria', 'siscomex', 'drawback', 'drawback consultoria', 'origem mercosul', 'cargas projeto', 'projeto de cargas', 'comércio internacional empresa', 'comercio internacional empresa'],
    'trading companies': ['trading', 'trading company', 'trading companies', 'trade', 'comercio internacional', 'comércio internacional', 'empresa de trading', 'casa de trading', 'trading import export', 'trading importacao exportacao', 'trading importação exportação', 'tradings', 'trade company', 'trade companies', 'trade internacional', 'agente de trading', 'agente comercial internacional', 'corretora internacional', 'corretora de comercio exterior', 'corretora de comércio exterior', 'comercializadora internacional', 'mesa de operacoes internacional', 'mesa de operações internacional', 'broker internacional', 'broker de commodities', 'tradings de commodities', 'trader de commodities', 'trading commodities agricolas', 'trading commodities agrícolas', 'trading de minerios', 'trading de minérios', 'trading de petroleo', 'trading de petróleo', 'trading de graos', 'trading de grãos', 'trading de cafe', 'trading de café', 'trading carbon credits', 'trading energy', 'empresa import export', 'casa import export'],

    // ===== LAVANDERIA =====
    'lavanderias': ['lavanderia', 'lavagem', 'tinturaria', 'casa da lavanderia', 'mundo da lavanderia', 'rei da lavanderia', 'império da lavanderia', 'lavanderia self service', 'lavanderia self-service', 'lavanderia automatica', 'lavanderia automática', 'lavanderia premium', 'lavanderia 24 horas', 'lavanderia 24h', 'lavanderia profissional', 'lavanderia industrial', 'lavanderia hospitalar', 'lavanderia hoteleira', 'lavanderia para hotel', 'lavanderia para restaurante', 'lavanderia executiva', 'lavanderia expressa', 'lavanderia delivery', 'lavanderia compartilhada', 'lavanderia condominio', 'lavanderia condomínio', 'lavanderia a seco', 'lavanderia a seco premium', 'lavagem a seco', 'tinturaria a seco', 'lavagem de tapetes', 'lavagem de tapete', 'lavagem de cortinas', 'lavagem de estofados', 'higienização de estofados', 'higienização de colchão', 'casa da limpeza textil', 'tinturaria express'],
    // ===== ENGENHARIA =====
    'empresas de engenharia mecânica': ['engenharia', 'engenharia mecanica', 'projeto mecanico', 'projetos mecanicos empresa', 'consultoria mecanica', 'engenharia de maquinas', 'mecanica de projetos empresa', 'empresa de projetos mecanicos', 'engenharia industrial mecanica'],
    'empresas de engenharia ambiental': ['engenharia', 'engenharia ambiental', 'meio ambiente', 'licenciamento ambiental', 'consultoria ambiental', 'gestao ambiental', 'gestão ambiental', 'estudo de impacto ambiental', 'meio ambiente empresa', 'consultoria ambiental empresa', 'licenciamento ambiental empresa'],
    'empresas de topografia': ['topografia', 'topógrafo', 'topografo', 'levantamento topografico', 'levantamento topográfico', 'agrimensura', 'agrimensor', 'georreferenciamento', 'georreferenciamento de imóveis', 'georreferenciamento de imoveis', 'georreferenciamento incra', 'incra georreferenciamento', 'levantamento planialtimétrico', 'levantamento planialtimetrico', 'levantamento cadastral', 'cadastro técnico', 'cadastro tecnico', 'medição de terreno', 'medicao de terreno', 'demarcação de lote', 'demarcacao de lote', 'demarcação de imóvel', 'demarcacao de imovel', 'topografia rural', 'topografia urbana', 'topografia para construção', 'topografia para construcao', 'topografia para loteamento', 'loteamento topografia', 'levantamento com drone', 'aerolevantamento', 'aerofotogrametria', 'fotogrametria', 'levantamento aéreo', 'levantamento aereo', 'levantamento com gnss', 'gnss topografia', 'rtk topografia', 'estação total topografia', 'estacao total topografia', 'topografia digital', 'topografia para mineração', 'topografia para mineracao', 'topografia para obra'],
    'empresas de demolição': ['demolicao', 'demolição', 'demolidora', 'empresa de demolição', 'empresa de demolicao', 'serviços de demolição', 'servicos de demolicao', 'demolição mecanizada', 'demolicao mecanizada', 'demolição manual', 'demolicao manual', 'demolição controlada', 'demolicao controlada', 'demolição com explosivos', 'demolição predial', 'demolicao predial', 'demolição industrial', 'demolicao industrial', 'demolição de prédios', 'demolicao de predios', 'demolição de edifícios', 'demolicao de edificios', 'demolição de galpões', 'demolicao de galpoes', 'demolição de chaminés', 'demolicao de chamines', 'demolição com martelete', 'rompimento de concreto', 'corte de concreto', 'corte com fio diamantado', 'fio diamantado', 'serra diamantada', 'demolição com escavadeira', 'remoção de entulho demolição', 'remocao de entulho demolicao', 'gestão de entulho demolição', 'reciclagem de entulho', 'demolição residencial', 'demolicao residencial', 'demolição comercial', 'demolicao comercial', 'desmontagem industrial', 'desmontagem de estruturas'],
    'empresas de fundações': ['fundacoes', 'fundações', 'fundacao profunda', 'fundação profunda', 'estacas fundacao', 'estacas fundação', 'estacas helice', 'estacas hélice', 'estaca helice continua', 'estaca hélice contínua', 'estaca raiz', 'estaca pre-moldada', 'estaca pré-moldada', 'estaca cravada', 'estaca strauss', 'estaca franki', 'tubulao', 'tubulão', 'tubulao a ceu aberto', 'tubulão a céu aberto', 'tubulao pneumatico', 'tubulão pneumático', 'parede diafragma', 'sapata fundacao', 'sapata fundação', 'radier fundacao', 'radier fundação', 'engenharia de fundacoes', 'engenharia de fundações', 'projeto de fundacao', 'projeto de fundação', 'sondagem para fundacao', 'sondagem para fundação', 'fundacao especial', 'fundação especial', 'estaca metalica', 'estaca metálica', 'micro estaca', 'microestaca', 'contencao de solo', 'contenção de solo', 'cortina atirantada', 'jet grouting', 'estabilizacao de solo', 'estabilização de solo', 'empresa de fundacoes', 'fundacoes profundas e rasas'],
    'empresas de perfuração de poços': ['perfuracao de pocos', 'perfuração de poços', 'poco artesiano', 'poço artesiano', 'poco', 'poço', 'perfuradora de poços', 'perfuradora de pocos', 'empresa de perfuração de poços', 'empresa de perfuracao de pocos', 'poço semi artesiano', 'poco semi artesiano', 'poço semi-artesiano', 'poço tubular', 'poco tubular', 'poço profundo', 'poco profundo', 'poço caipira', 'poco caipira', 'manutenção de poço', 'manutencao de poco', 'limpeza de poço artesiano', 'limpeza de poco artesiano', 'limpeza de poço', 'desinfecção de poço', 'desinfeccao de poco', 'análise de água de poço', 'analise de agua de poco', 'outorga de poço', 'outorga de poco', 'projeto hidrogeológico', 'projeto hidrogeologico', 'hidrogeologia', 'sondagem hidrogeológica', 'sondagem hidrogeologica', 'instalação de bomba submersa', 'instalacao de bomba submersa', 'bomba submersa empresa', 'reservatório elevado', 'reservatorio elevado', 'caixa d agua poço', 'casa de bomba', 'tratamento de água de poço', 'tratamento de agua de poco', 'perfuração rotativa', 'perfuracao rotativa', 'perfuração com ar comprimido'],
    'empresas de energia eólica': ['energia eolica', 'energia eólica', 'aerogerador', 'turbina eolica', 'turbina eólica', 'aerogeradores', 'turbinas eólicas', 'turbinas eolicas', 'parque eólico', 'parque eolico', 'parques eólicos', 'parques eolicos', 'usina eólica', 'usina eolica', 'fazenda eólica', 'fazenda eolica', 'energia renovável eólica', 'energia renovavel eolica', 'projeto eólico', 'projeto eolico', 'instalação de aerogeradores', 'instalacao de aerogeradores', 'manutenção de aerogeradores', 'manutencao de aerogeradores', 'manutenção de parques eólicos', 'manutencao de parques eolicos', 'o&m eólico', 'o&m eolico', 'operação e manutenção eólica', 'operacao e manutencao eolica', 'medição eólica', 'medicao eolica', 'torres anemométricas', 'torres anemometricas', 'consultoria em energia eólica', 'epc eólico', 'epc eolico', 'engenharia eólica', 'engenharia eolica', 'pas de aerogerador', 'pás de aerogerador', 'energia limpa eólica', 'fabricante de aerogeradores', 'componentes para aerogeradores', 'pequenas centrais eólicas', 'energia eólica offshore', 'energia eólica onshore'],
    // ===== SALGADOS =====
    'salgadeiros': ['salgadeiro', 'salgadeira', 'salgadeiros', 'salgados', 'salgadinhos', 'fabrica de salgados', 'fábrica de salgados', 'casa do salgado', 'casa de salgados', 'mundo do salgado', 'rei do salgado', 'império do salgado', 'salgados para festa', 'salgados para festas', 'salgados festa', 'salgados sob encomenda', 'encomenda de salgados', 'salgados congelados', 'salgados pre-assados', 'salgados pré-assados', 'salgados fritos', 'salgados assados', 'salgados artesanais', 'salgados gourmet', 'salgados premium', 'coxinha', 'coxinhas', 'casa da coxinha', 'kibe', 'kibes', 'risoles', 'risoli', 'risolis', 'pao de queijo salgado', 'pão de queijo salgado', 'esfiha salgado', 'empada', 'empadas', 'empadinha', 'empadinhas', 'mini salgados', 'salgados delivery', 'buffet de salgados', 'salgaderia', 'salgaderias', 'fritanga', 'fritangas'],
    'poké bowls': ['poke', 'poké', 'poke bowl', 'poké bowl', 'poke bowls', 'poké bowls', 'comida havaiana', 'culinaria havaiana', 'culinária havaiana', 'restaurante havaiano', 'casa do poke', 'casa do poké', 'mundo do poke', 'mundo do poké', 'rei do poke', 'império do poke', 'poke house', 'poke shop', 'poke bar', 'poke gourmet', 'poke premium', 'poke fit', 'poke fitness', 'poke vegano', 'poke vegetariano', 'poke saudavel', 'poke saudável', 'poke salmao', 'poke salmão', 'poke atum', 'poke atum picante', 'poke camarao', 'poke camarão', 'poke delivery', 'poke express', 'comida saudavel poke', 'comida saudável poke', 'bowl havaiano', 'bowl saudavel', 'bowl saudável', 'sushi e poke', 'restaurante poke', 'casa do bowl', 'poke and roll'],
    'creperies': ['creperie', 'creperies', 'crepe', 'crepes', 'casa do crepe', 'casa de crepes', 'cantinho do crepe', 'mundo do crepe', 'rei do crepe', 'imperio do crepe', 'crepe gourmet', 'crepe artesanal', 'crepe doce', 'crepe salgado', 'crepe frances', 'crepe na chapa', 'crepe no palito', 'crepe no copo', 'crepoca', 'creperia', 'creperias', 'crepe express', 'crepe da hora', 'crepe e cia', 'cafe e crepe', 'cantinho dos crepes', 'crepe boutique', 'crepe e waffles', 'crepe vegetariano', 'crepe vegano', 'crepe integral', 'crepe sem gluten', 'crepe diet'],
    'casas de crepe': ['casa de crepe', 'casas de crepe', 'crepe', 'crepes', 'creperie', 'creperies', 'creperia', 'creperias', 'casa do crepe', 'mundo do crepe', 'rei do crepe', 'imperio do crepe', 'império do crepe', 'crepe gourmet', 'crepe artesanal', 'crepe doce', 'crepe salgado', 'crepe frances', 'crepe francês', 'crepe na chapa', 'crepe no palito', 'crepe no copo', 'crepoca', 'crepoka', 'crepe express', 'crepe delivery', 'crepe da hora', 'crepe e cia', 'cantinho do crepe', 'cantinho dos crepes', 'crepe boutique', 'crepe e waffles', 'crepe vegetariano', 'crepe vegano', 'crepe integral', 'crepe sem gluten', 'crepe sem glúten', 'crepe diet', 'crepe fit', 'crepe fitness', 'crepe street', 'food truck crepe', 'crepe bar'],
    'casas de waffle': ['casa de waffle', 'casas de waffle', 'waffle', 'waffles', 'waffleria', 'wafflerias', 'mundo do waffle', 'rei do waffle', 'cantinho do waffle', 'imperio do waffle', 'waffle gourmet', 'waffle artesanal', 'waffle doce', 'waffle salgado', 'waffle belga', 'waffle americano', 'casa do waffle', 'waffle e cia', 'waffle express', 'waffle e cafe', 'waffle e sorvete', 'waffle no palito', 'waffle e cookie', 'waffle e brigadeiro', 'waffle e nutella', 'waffle e frutas', 'waffle e chocolate', 'crepes e waffles', 'cafe e waffle', 'waffle bar', 'waffleria gourmet', 'waffle delivery'],
    'tapiocarias': ['tapiocaria', 'tapiocarias', 'tapioca', 'tapiocas', 'casa da tapioca', 'casa de tapioca', 'mundo da tapioca', 'imperio da tapioca', 'império da tapioca', 'rei da tapioca', 'tapioca gourmet', 'tapioca artesanal', 'tapioca caseira', 'tapioca delivery', 'tapioca express', 'tapioca recheada', 'tapioca doce', 'tapioca salgada', 'tapioca fitness', 'tapioca fit', 'tapioca light', 'tapioca sem gluten', 'tapioca natural', 'tapioca premium', 'tapioca nordestina', 'tapioca paraense', 'tapioca pernambucana', 'tapioca cearense', 'casa nordestina tapioca', 'casa do nordeste tapioca', 'goma de tapioca', 'tapioca recheio doce', 'tapioca recheio salgado', 'tapiocaria express', 'tapiocaria delivery', 'tapiocaria gourmet', 'tapiocaria caseira', 'tapiocaria nordestina', 'tapiocaria do nordeste', 'casa da goma tapioca', 'tapiocaria fitness'],

    // ===== MISSING CATEGORIES - SERVIÇOS DIVERSOS =====
    'lojas de aviamentos': ['aviamentos', 'aviamento', 'armarinho', 'armarinhos', 'botoes', 'botões', 'ziper', 'zíper', 'linhas', 'casa de aviamentos', 'mundo dos aviamentos', 'rei dos aviamentos', 'império dos aviamentos', 'casa do armarinho', 'mundo do armarinho', 'casa de armarinhos', 'aviamentos e armarinho', 'aviamentos para costura', 'casa da costura aviamentos', 'casa das linhas', 'agulhas e linhas', 'agulhas para costura', 'agulhas de tricô', 'agulhas de croche', 'casa do crochê', 'casa do tricô', 'lãs e linhas', 'tecidos e aviamentos', 'casa de tecidos e aviamentos', 'mercearia de aviamentos', 'aviamentos para confecção', 'aviamentos para confeccao', 'fitas e elásticos', 'casa das fitas', 'casa dos elásticos', 'rendas e bordados loja', 'rendas loja', 'aviamentos premium', 'aviamentos atacado'],
    'lojas de aviamentos e armarinhos': ['aviamentos', 'armarinho', 'armarinhos', 'botoes', 'botões', 'ziper', 'zíper', 'loja de aviamentos', 'loja de armarinhos', 'casa de aviamentos', 'casa de armarinhos', 'aviamentos para costura', 'aviamentos e tecidos', 'aviamentos atacado', 'linhas e agulhas', 'linhas para costura', 'agulhas para costura', 'fitas e cordoes', 'fitas e cordões', 'la para tricô', 'lã para tricô', 'la para crochê', 'lã para crochê', 'apliques bordados', 'paetês', 'paetes', 'rendas e bordados', 'enfeites para roupas', 'aviamentos infantis', 'feltro e EVA', 'galões e fitas', 'cordões e cadarços', 'cordoes e cadarcos', 'tecido e aviamentos'],
    'empresas de gulla': ['gulla', 'gullas', 'gulosices', 'doces', 'guloseimas', 'casa de doces', 'casa dos doces', 'mundo dos doces', 'rei dos doces', 'império dos doces', 'doces finos', 'docinhos', 'docinhos de festa', 'docinhos para festa', 'docinhos sob encomenda', 'docinhos gourmet', 'docinhos artesanais', 'doces para festas', 'doces personalizados', 'mesa de doces', 'mesa de guloseimas', 'guloseimas para festa', 'guloseimas sob encomenda', 'doceira', 'doceiras', 'doceria', 'docerias', 'casa da doceria', 'cake shop', 'candy shop', 'candy bar', 'candy color', 'distribuidora de doces', 'atacado de doces', 'fabrica de doces', 'fábrica de doces', 'producao de doces', 'produção de doces', 'docinhos brigadeiro', 'casa do brigadeiro', 'brigaderia', 'brigaderias', 'docinho gourmet', 'doces premium'],
    'lojas de móveis': ['moveis', 'móveis', 'moveis planejados', 'móveis planejados', 'marcenaria', 'loja de moveis', 'loja de móveis', 'casa dos móveis', 'mundo dos móveis', 'rei dos móveis', 'império dos móveis', 'móveis sob medida', 'móveis modulados', 'móveis para escritório', 'móveis para cozinha', 'móveis para sala', 'móveis para quarto', 'móveis para banheiro', 'móveis residenciais', 'móveis comerciais', 'móveis para empresa', 'móveis populares loja', 'móveis premium loja', 'móveis usados', 'casa de móveis usados', 'fábrica de móveis', 'fabrica de moveis', 'móveis e decoração', 'móveis sob medida loja', 'móveis design loja', 'móveis modernos loja', 'móveis rústicos loja', 'móveis estofados loja', 'móveis estofados', 'estofados loja', 'casa dos estofados', 'sofas loja', 'sofás loja', 'casa do sofá', 'mesas e cadeiras loja'],
    'casas lotéricas': ['casa loterica', 'casa lotérica', 'casas lotericas', 'casas lotéricas', 'loterica', 'lotérica', 'lotericas', 'lotéricas', 'loteria', 'loterias', 'agente lotérico', 'agente loterico', 'unidade lotérica', 'unidade loterica', 'lotérica caixa', 'loterica caixa', 'caixa lotérica', 'caixa loterica', 'aposta', 'apostas', 'mega sena', 'mega-sena', 'lotofacil', 'lotofácil', 'quina', 'lotomania', 'timemania', 'dia de sorte', 'dupla sena', 'super sete', 'recebimento de contas', 'pagamento de contas lotérica', 'pagamento de boletos lotérica', 'recebimento de boletos', 'casa de apostas lotérica', 'banca de apostas', 'banca lotérica', 'caixa aqui', 'correspondente caixa', 'casa lotérica e bazar', 'lotérica e papelaria', 'lotérica conveniada', 'sorteios da caixa'],
    'cartórios': ['cartorio', 'cartório', 'registro civil', 'tabelionato', 'notas', 'cartório de notas', 'cartorio de notas', 'cartório de registro', 'cartório de registro civil', 'cartório de registro de imóveis', 'cartorio de registro de imoveis', 'tabelionato de notas', 'tabelionato de protesto', 'cartório de protesto', 'cartório de títulos', 'cartório de títulos e documentos', 'rtd', 'cartório rtd', 'cartório eleitoral', 'cartório de pessoas jurídicas', 'cartório de pessoas juridicas', 'oficial de registro', 'serventia extrajudicial', 'serventia notarial', 'casa do cartório', 'cartorário', 'oficial de notas', 'cartório do interior', 'cartório central', 'cartório judicial', 'cartório distrital', 'cartório regional', 'reconhecimento de firma', 'autenticação cartório', 'lavratura de escrituras'],
    'despachantes': ['despachante', 'despachantes', 'despachante veicular', 'despachantes veiculares', 'despachante de transito', 'despachante de trânsito', 'despachante automotivo', 'despachante para veiculo', 'despachante para veículo', 'detran', 'detran despachante', 'transferencia de veiculo', 'transferência de veículo', 'transferencia de propriedade', 'transferência de propriedade', 'licenciamento veicular', 'licenciamento de veiculo', 'licenciamento de veículo', 'emissao de cnh', 'emissão de cnh', 'renovacao de cnh', 'renovação de cnh', 'primeira habilitacao', 'primeira habilitação', 'segunda via cnh', 'segunda via crv', 'segunda via crlv', 'crv crlv', 'multas detran', 'recurso de multa', 'recurso de multas', 'baixa de veiculo', 'baixa de veículo', 'leilao detran', 'leilão detran', 'vistoria veicular', 'pesquisa veicular', 'historico de veiculo', 'histórico de veículo', 'casa do despachante', 'escritorio de despachantes', 'escritório de despachantes', 'despachante autorizado', 'cadastro de veiculo', 'cadastro de veículo', 'documentação veicular', 'documentacao veicular'],
    'estacionamentos': ['estacionamento', 'estacionamentos', 'garagem', 'parking', 'vaga', 'vagas', 'estacionamento rotativo', 'estacionamento privado', 'estacionamento coberto', 'estacionamento descoberto', 'estacionamento 24 horas', 'estacionamento 24h', 'estacionamento mensalista', 'estacionamento por hora', 'estacionamento por hora loja', 'parking lot', 'casa do estacionamento', 'mundo do estacionamento', 'pátio de estacionamento', 'patio de estacionamento', 'garagem comercial', 'garagem residencial', 'garagem mensal', 'estacionamento de veículos', 'estacionamento de veiculos', 'estacionamento de motos', 'estacionamento para motos', 'estacionamento aeroporto', 'estacionamento shopping', 'estacionamento valet', 'manobristas', 'valet parking', 'casa do valet', 'estacionamento premium', 'estacionamento conveniado', 'lava jato e estacionamento', 'estacionamento valet privativo'],
    'funerárias': ['funeraria', 'funerária', 'funerarias', 'funerárias', 'casa funeraria', 'casa funerária', 'servico funerario', 'serviço funerário', 'servicos funerarios', 'serviços funerários', 'velorio', 'velório', 'sala de velorio', 'sala de velório', 'capela mortuaria', 'capela mortuária', 'cemiterio', 'cemitério', 'cemiterio parque', 'cemitério parque', 'cemiterio municipal', 'jazigo', 'sepultamento', 'crematorio', 'crematório', 'cremacao', 'cremação', 'plano funerario', 'plano funerário', 'assistencia funeraria', 'assistência funerária', 'urnas funerarias', 'urnas funerárias', 'caixao', 'caixão', 'translado funerario', 'transporte funerario', 'preparacao de corpo', 'tanatopraxia', 'memorial funeraria', 'grupo funerario', 'previda funeraria'],
    'casas de repouso': ['casa de repouso', 'casas de repouso', 'asilo', 'asilos', 'lar de idosos', 'lares de idosos', 'lar dos idosos', 'residencial senior', 'residencial sênior', 'residencial para idosos', 'residencial geriatrico', 'residencial geriátrico', 'clinica geriatrica', 'clínica geriátrica', 'clinica de repouso', 'clínica de repouso', 'instituicao de longa permanencia', 'instituição de longa permanência', 'ilpi', 'cuidados com idosos', 'cuidador de idosos empresa', 'lar geriatrico', 'lar geriátrico', 'casa de cuidados', 'casa de convivencia', 'casa de convivência', 'centro dia idoso', 'centro-dia para idosos', 'recanto dos idosos', 'recanto do idoso', 'pousada para idosos', 'hospedagem para idosos', 'lar terceira idade', 'casa terceira idade', 'cuidados especiais para idosos', 'home care para idosos', 'casa de retiro para idosos', 'residencia para idosos', 'residência para idosos', 'morada do idoso'],
    'creches e berçários': ['creche', 'creches', 'bercario', 'berçário', 'bercarios', 'berçários', 'educacao infantil', 'educação infantil', 'maternal', 'pre escola', 'pré-escola', 'pre-escola', 'escola maternal', 'escolinha maternal', 'escolinha de educacao infantil', 'escolinha de educação infantil', 'escola de educacao infantil', 'escola de educação infantil', 'creche escola', 'creche-escola', 'creche infantil', 'creche bilingue', 'creche bilíngue', 'centro de educacao infantil', 'centro de educação infantil', 'cei', 'centro de desenvolvimento infantil', 'cdi', 'creche conveniada', 'creche particular', 'creche municipal', 'casa da crianca', 'casa da criança', 'mundo da crianca', 'mundo infantil creche', 'jardim de infancia', 'jardim de infância', 'jardim escola', 'kinder', 'kindergarten', 'pré-maternal', 'pre-maternal', 'baby care', 'baby class', 'estimulacao precoce', 'estimulação precoce'],
    'escolas particulares': ['colegio', 'escola', 'escola particular', 'colegio particular', 'escola privada', 'colegio privado', 'colégio privado', 'instituicao de ensino privada', 'instituição de ensino privada', 'instituicao de ensino particular', 'escola premium', 'ensino particular'],
    'faculdades e universidades': ['faculdade', 'faculdades', 'universidade', 'universidades', 'centro universitario', 'centro universitário', 'centros universitarios', 'centros universitários', 'instituicao de ensino superior', 'instituição de ensino superior', 'ies', 'ensino superior', 'graduacao', 'graduação', 'pos graduacao', 'pós-graduação', 'pos-graduacao', 'mestrado', 'doutorado', 'mba', 'mba executivo', 'faculdade particular', 'faculdade privada', 'universidade particular', 'universidade privada', 'campus universitario', 'campus universitário', 'unidade universitaria', 'unidade universitária', 'polo de ensino', 'polo ead', 'polo presencial', 'faculdade ead', 'faculdade a distancia', 'faculdade à distância', 'faculdade tecnologica', 'faculdade tecnológica', 'faculdade de tecnologia', 'fatec', 'utfpr', 'instituto federal', 'instituto superior', 'escola superior', 'colegio universitario', 'colégio universitário'],
    'cursos técnicos e profissionalizantes': ['curso tecnico', 'curso técnico', 'cursos tecnicos', 'cursos técnicos', 'profissionalizante', 'curso profissionalizante', 'cursos profissionalizantes', 'senai', 'senac', 'senar', 'senat', 'sebrae cursos', 'qualificacao profissional', 'qualificação profissional', 'capacitacao profissional', 'capacitação profissional', 'escola tecnica', 'escola técnica', 'escolas tecnicas', 'escolas técnicas', 'instituto tecnico', 'instituto técnico', 'colegio tecnico', 'colégio técnico', 'curso de soldador', 'curso de eletricista', 'curso de mecanico', 'curso de mecânico', 'curso de enfermagem', 'curso tecnico de enfermagem', 'curso técnico de enfermagem', 'curso tecnico em informatica', 'curso técnico em informática', 'curso tecnico em administracao', 'curso técnico em administração', 'curso tecnico em logistica', 'curso técnico em logística', 'curso tecnico em seguranca do trabalho', 'curso técnico em segurança do trabalho', 'tecnico em radiologia', 'técnico em radiologia', 'tecnico em edificacoes', 'técnico em edificações', 'tecnico em quimica', 'técnico em química', 'curso de auxiliar', 'curso de assistente', 'curso de operador', 'cursos rapidos', 'cursos rápidos'],
    'cursos preparatórios': ['curso preparatorio', 'curso preparatório', 'cursos preparatorios', 'cursos preparatórios', 'cursinho', 'cursinhos', 'pre vestibular', 'pré-vestibular', 'pre-vestibular', 'cursinho pre vestibular', 'cursinho pré-vestibular', 'preparatorio enem', 'preparatório enem', 'curso para enem', 'preparatorio concursos', 'preparatório concursos', 'curso para concursos', 'preparatorio para concursos', 'preparatório para concursos', 'preparatorio militar', 'preparatório militar', 'preparatorio para escola militar', 'preparatório para escola militar', 'preparatorio policia', 'preparatório polícia', 'preparatorio pm', 'preparatório pm', 'preparatorio prf', 'preparatório prf', 'preparatorio bombeiro', 'preparatório bombeiro', 'preparatorio oab', 'preparatório oab', 'preparatorio medicina', 'preparatório medicina', 'curso pre vestibular', 'curso pré-vestibular', 'curso pre med', 'curso pré-med', 'cursinho popular', 'cursinho comunitario', 'cursinho comunitário', 'curso intensivo', 'curso extensivo'],
    'cursos profissionalizantes': ['curso profissionalizante', 'cursos profissionalizantes', 'profissionalizante', 'curso tecnico', 'curso técnico', 'qualificacao', 'qualificação', 'qualificacao profissional', 'qualificação profissional', 'capacitacao', 'capacitação', 'capacitacao profissional', 'capacitação profissional', 'cursos rapidos', 'cursos rápidos', 'cursos livres', 'curso livre', 'curso de capacitacao', 'curso de capacitação', 'curso de aperfeicoamento', 'curso de aperfeiçoamento', 'curso de formacao', 'curso de formação', 'centro de qualificacao', 'centro de qualificação', 'centro de capacitacao', 'centro de capacitação', 'curso de eletricista', 'curso de encanador', 'curso de pedreiro', 'curso de cabeleireiro', 'curso de manicure', 'curso de maquiagem', 'curso de barbeiro', 'curso de design de sobrancelhas', 'curso de microblading', 'curso de massoterapia', 'curso de massagista', 'curso de cozinheiro', 'curso de garcom', 'curso de garçom', 'curso de churrasqueiro', 'curso de confeiteiro', 'curso de panificacao', 'curso de panificação'],
    'agências de viagens': ['agencia de viagens', 'agência de viagens', 'agencias de viagens', 'agências de viagens', 'agencia de viagem', 'agência de viagem', 'agencia de turismo', 'agência de turismo', 'turismo', 'agencia turistica', 'agência turística', 'pacote turistico', 'pacote turístico', 'pacotes turisticos', 'pacotes turísticos', 'pacote de viagem', 'pacotes de viagem', 'viagem', 'viagens', 'viagens nacionais', 'viagens internacionais', 'cruzeiros maritimos', 'cruzeiros marítimos', 'cruzeiro', 'cruzeiros', 'consultor de viagens', 'consultora de viagens', 'consultoria de viagens', 'operadora de turismo', 'casa do turismo', 'mundo das viagens', 'rei das viagens', 'agencia cvc', 'agência cvc', 'agencia decolar', 'agência decolar', 'casa da viagem', 'agencia de intercambio', 'agência de intercâmbio', 'intercambio', 'intercâmbio', 'visto e passaporte', 'agencia receptiva', 'agência receptiva', 'turismo receptivo', 'turismo emissivo', 'agencia emissiva', 'agência emissiva', 'reserva de hoteis', 'reserva de hotéis', 'reserva de passagens', 'agencia de eventos e viagens'],
    'casas de câmbio': ['casa de cambio', 'casa de câmbio', 'casas de cambio', 'casas de câmbio', 'cambio', 'câmbio', 'moeda estrangeira', 'compra e venda de moedas', 'compra de dolar', 'compra de dólar', 'venda de dolar', 'venda de dólar', 'compra de euro', 'venda de euro', 'compra de libra', 'venda de libra', 'cambio turismo', 'câmbio turismo', 'cambio para viagem', 'câmbio para viagem', 'cambio dolar', 'câmbio dólar', 'cambio comercial', 'câmbio comercial', 'cambio remessa', 'câmbio remessa', 'remessa internacional', 'remessa exterior', 'remessa para o exterior', 'envio de dinheiro exterior', 'envio de dinheiro internacional', 'transferencia internacional', 'transferência internacional', 'cartao pre pago internacional', 'cartão pré-pago internacional', 'cartao multimoeda', 'cartão multimoeda', 'travel money', 'casa do dolar', 'casa do dólar', 'mundo do cambio', 'mundo do câmbio', 'corretora de cambio', 'corretora de câmbio', 'fidc cambio', 'cotacao do dolar', 'cotação do dólar', 'cambio loja', 'câmbio loja'],
    'financeiras e crédito': ['financeira', 'financeiras', 'credito', 'crédito', 'emprestimo', 'empréstimo', 'emprestimos', 'empréstimos', 'consorcio', 'consórcio', 'consorcios', 'consórcios', 'casa do credito', 'casa do crédito', 'mundo do credito', 'mundo do crédito', 'rei do credito', 'rei do crédito', 'império do crédito', 'imperio do credito', 'emprestimo pessoal', 'empréstimo pessoal', 'emprestimo consignado', 'empréstimo consignado', 'consignado inss', 'consignado servidor', 'consignado privado', 'antecipacao fgts', 'antecipação fgts', 'antecipacao saque aniversario', 'antecipação saque aniversário', 'credito pessoal', 'crédito pessoal', 'credito consignado', 'crédito consignado', 'credito imobiliario', 'crédito imobiliário', 'credito veicular', 'crédito veicular', 'financiamento de veiculo', 'financiamento de veículo', 'financiamento imobiliario', 'financiamento imobiliário', 'refinanciamento', 'refinanciamento de veiculo', 'refinanciamento de imovel', 'refinanciamento de imóvel', 'home equity', 'cartao de credito', 'cartão de crédito', 'crefisa', 'agibank', 'bancoob', 'bancoob credito', 'sicoob credito', 'correspondente bancario', 'correspondente bancário', 'cdc credito direto', 'cdc crédito direto', 'fintech credito', 'fintech crédito'],
    'cooperativas de crédito': ['cooperativa de credito', 'cooperativa de crédito', 'cooperativas de credito', 'cooperativas de crédito', 'sicoob', 'sicredi', 'unicred', 'cresol', 'unicred coop', 'cooperativa financeira', 'cooperativas financeiras', 'cooperativismo de credito', 'cooperativismo de crédito', 'cooperativa bancaria', 'cooperativa bancária', 'cooperativa de economia', 'cooperativa singular', 'cooperativa central', 'central de cooperativas', 'sistema cooperativo', 'cresol confederação', 'sicoob central', 'sicredi central', 'cooperativa rural', 'cooperativa de servidores', 'cooperativa de credito mutuo', 'cooperativa de crédito mútuo', 'sicoob agencia', 'sicoob agência', 'sicredi agencia', 'sicredi agência', 'unicred agencia', 'unicred agência', 'cooperativa de credito empresarial', 'cooperativa de crédito empresarial', 'cooperativa de credito rural', 'cooperativa de crédito rural', 'cooperativa de credito agropecuaria', 'cooperativa de crédito agropecuária', 'casa cooperativa', 'casa cooperativa de credito', 'sicoobcoop', 'cresol coop'],
    'seguradoras': ['seguradora', 'seguros', 'seguro', 'corretora de seguros', 'casa de seguros', 'mundo dos seguros', 'rei dos seguros', 'império dos seguros', 'corretor de seguros', 'corretagem de seguros', 'seguros gerais', 'seguros de vida', 'seguros automotivos', 'seguros auto', 'seguros residenciais', 'seguros empresariais', 'seguros para empresa', 'seguros para condomínio', 'seguros para condominio', 'seguros viagem', 'seguros de viagem', 'seguros saúde', 'seguros saude', 'seguros odontológicos', 'seguros odontologicos', 'seguros patrimoniais', 'casa do seguro auto', 'casa do seguro de vida', 'previdência privada', 'previdencia privada', 'seguros pet', 'seguros para pet', 'consórcios e seguros', 'consorcios e seguros', 'corretora porto seguro', 'corretora bradesco seguros', 'corretora sulamérica', 'corretora de seguros premium'],
    'associações de proteção veicular': ['associacao de protecao veicular', 'associação de proteção veicular', 'associacoes de protecao veicular', 'associações de proteção veicular', 'protecao veicular', 'proteção veicular', 'associacao de protecao automotiva', 'associação de proteção automotiva', 'protecao automotiva', 'proteção automotiva', 'associacao de protecao de veiculos', 'associação de proteção de veículos', 'cooperativa de protecao veicular', 'cooperativa de proteção veicular', 'clube de protecao veicular', 'clube de proteção veicular', 'protecao patrimonial veicular', 'proteção patrimonial veicular', 'protecao mutualista veicular', 'proteção mutualista veicular', 'mutua veicular', 'mútua veicular', 'rastreamento e protecao veicular', 'rastreamento e proteção veicular', 'protecao veicular caminhao', 'proteção veicular caminhão', 'protecao veicular moto', 'proteção veicular moto', 'protecao veicular frota', 'proteção veicular frota', 'protecao auto associativa', 'proteção auto associativa'],
    'escritórios de regulação de sinistros': ['regulacao de sinistros', 'regulação de sinistros', 'regulador de sinistros', 'reguladora de sinistros', 'reguladores de sinistros', 'escritorio de regulacao de sinistros', 'escritório de regulação de sinistros', 'escritorios de regulacao de sinistros', 'escritórios de regulação de sinistros', 'regulacao de sinistro', 'regulação de sinistro', 'pericia de sinistros', 'perícia de sinistros', 'perito de sinistros', 'perito em sinistros', 'pericia securitaria', 'perícia securitária', 'perito securitario', 'perito securitário', 'analise de sinistros', 'análise de sinistros', 'liquidacao de sinistros', 'liquidação de sinistros', 'gestao de sinistros', 'gestão de sinistros', 'consultoria em sinistros', 'assessoria em sinistros', 'regulacao securitaria', 'regulação securitária', 'investigacao de sinistros', 'investigação de sinistros', 'vistoria de sinistros', 'vistoriador de sinistros', 'reguladora de seguros', 'regulador de seguros', 'pericia de seguros', 'perícia de seguros', 'sinistro auto', 'sinistro automotivo', 'sinistro residencial', 'sinistro empresarial', 'sinistro patrimonial', 'regulacao de sinistros auto', 'regulação de sinistros auto', 'regulacao de sinistros patrimoniais', 'regulação de sinistros patrimoniais', 'regulacao de sinistros massificados', 'regulação de sinistros massificados', 'claims management', 'loss adjuster', 'ajuste de sinistros', 'ajustador de sinistros', 'escritorio pericial securitario', 'escritório pericial securitário'],
    'empresas de mudanças': ['mudanca', 'mudança', 'empresa de mudancas', 'empresa de mudanças', 'frete', 'carreto', 'carretos', 'fretes e mudanças', 'fretes e carretos', 'mudanças residenciais', 'mudancas residenciais', 'mudanças comerciais', 'mudancas comerciais', 'mudanças corporativas', 'mudancas corporativas', 'mudanças intermunicipais', 'mudancas intermunicipais', 'mudanças interestaduais', 'mudancas interestaduais', 'mudanças internacionais', 'mudancas internacionais', 'transporte de mudanças', 'transporte de mudancas', 'guarda móveis mudança', 'guarda moveis mudanca', 'self storage mudanças', 'embalagem para mudanças', 'embalagem para mudancas', 'içamento de móveis', 'icamento de moveis', 'içamento de carga', 'icamento de carga', 'guincho para mudanças', 'mudança com içamento', 'mudanca com icamento', 'transporte de cargas mudanças', 'transporte de cargas mudancas', 'mudança expressa', 'mudanca expressa', 'mudança rápida', 'mudanca rapida', 'serviço de mudanças premium', 'mudança planejada', 'logística de mudanças', 'logistica de mudancas'],
    'guardas-móveis': ['guarda moveis', 'guarda móveis', 'guarda-moveis', 'guarda-móveis', 'guardamoveis', 'self storage', 'selfstorage', 'self-storage', 'armazenagem', 'armazenagem de moveis', 'armazenagem de móveis', 'depósito de móveis', 'deposito de moveis', 'box para guardar moveis', 'box para guardar móveis', 'box self storage', 'aluguel de box', 'aluguel de boxes', 'aluguel de depósito', 'aluguel de deposito', 'casa do guarda moveis', 'mundo do guarda moveis', 'guarda volumes', 'guarda volumes empresarial', 'mini storage', 'mini deposito', 'mini depósito', 'storage residencial', 'storage empresarial', 'armazenagem temporaria', 'armazenagem temporária', 'armazenamento de bens', 'guarda de pertences', 'guarda de mobília', 'guarda de mobilia', 'galpão de armazenagem', 'galpao de armazenagem', 'box de armazenamento', 'depósito self service', 'deposito self service', 'guarda moveis seguro', 'guarda moveis climatizado', 'casa do storage'],
    'empresas de reciclagem': ['reciclagem', 'recicladora', 'coleta seletiva', 'cooperativa de reciclagem', 'empresa de reciclagem', 'usina de reciclagem', 'cooperativa de reciclagem de materiais', 'gestão de resíduos', 'gestao de residuos', 'gerenciamento de resíduos', 'gerenciamento de residuos', 'logística reversa', 'logistica reversa', 'reciclagem de papel', 'reciclagem de plástico', 'reciclagem de plastico', 'reciclagem de metais', 'reciclagem de eletrônicos', 'reciclagem de eletronicos', 'reciclagem de vidro', 'reciclagem de pneus', 'reciclagem de óleo', 'reciclagem de oleo', 'reciclagem de óleo de cozinha', 'reciclagem de baterias', 'reciclagem de pilhas', 'reciclagem de entulho', 'reciclagem de construção civil', 'reciclagem de construcao civil', 'reciclagem industrial', 'destinação de resíduos', 'destinacao de residuos', 'destinação ambientalmente correta', 'destinação final de resíduos', 'destinação de resíduos perigosos', 'manejo de resíduos', 'manejo de residuos', 'mtr', 'mtr empresa', 'transportadora de resíduos', 'transportadora de residuos', 'aterro sanitário', 'aterro sanitario', 'incineração de resíduos', 'compostagem industrial'],
    'sucateiros': ['sucateiro', 'sucateiros', 'sucateira', 'sucata', 'sucatas', 'ferro velho', 'ferro-velho', 'comercio de sucata', 'comércio de sucata', 'compra de sucata', 'venda de sucata', 'comprador de sucata', 'compra de ferro', 'compra de cobre', 'compra de aluminio', 'compra de alumínio', 'compra de bronze', 'compra de inox', 'compra de aco', 'compra de aço', 'compra de metais', 'comercio de metais', 'comércio de metais', 'sucata metalica', 'sucata metálica', 'sucata de cobre', 'sucata de aluminio', 'sucata de alumínio', 'sucata ferrosa', 'sucata nao ferrosa', 'sucata não ferrosa', 'reciclagem de sucata', 'depósito de sucata', 'deposito de sucata', 'comprador de cobre', 'comprador de bateria', 'compra de baterias usadas', 'compra de carcaca', 'compra de carcaça', 'compra de motor usado', 'desmanche', 'desmanches', 'desmonte de veiculos', 'desmonte de veículos', 'sucateiro premium', 'sucateiro atacado'],
    'ferro-velhos': ['ferro velho', 'ferro-velho', 'ferros velhos', 'ferros-velhos', 'sucata', 'sucatas', 'sucateiro', 'reciclagem de metais', 'compra de ferro velho', 'venda de ferro velho', 'casa do ferro velho', 'mundo do ferro velho', 'rei do ferro velho', 'comprador de ferro velho', 'depósito de ferro velho', 'deposito de ferro velho', 'patio de ferro velho', 'pátio de ferro velho', 'compra de cobre ferro velho', 'compra de aluminio ferro velho', 'compra de alumínio ferro velho', 'compra de inox ferro velho', 'desmanche de carro', 'desmanche de veiculo', 'desmanche de veículo', 'desmanche de moto', 'desmonte automotivo', 'pecas usadas automotivas', 'peças usadas automotivas', 'compra de carcaca de carro', 'compra de carcaça de carro', 'compra de motor usado', 'compra de cambio usado', 'compra de câmbio usado', 'compra de bateria velha', 'compra de chassi', 'compra de lata velha', 'casa de pecas usadas', 'casa de peças usadas', 'ferro velho automotivo', 'ferro velho residencial', 'ferro velho industrial', 'ferro velho atacado', 'ferro velho de metais nao ferrosos', 'ferro velho de metais não ferrosos'],
    'empresas de elevadores': ['elevador', 'elevadores', 'escadas rolantes', 'escada rolante', 'esteira rolante', 'esteiras rolantes', 'elevador residencial', 'elevador comercial', 'elevador industrial', 'elevador de carga', 'elevador hospitalar', 'elevador panorâmico', 'elevador panoramico', 'elevador para cadeirantes', 'plataforma elevatória', 'plataforma elevatoria', 'plataforma para cadeirante', 'plataforma para idosos', 'monta-cargas', 'monta cargas', 'monta carros', 'elevador automotivo', 'elevador para veículos', 'elevador para veiculos', 'instalação de elevadores', 'instalacao de elevadores', 'manutenção de elevadores', 'manutencao de elevadores', 'modernização de elevadores', 'modernizacao de elevadores', 'reforma de elevadores', 'cabine de elevador', 'porta de elevador', 'sistema de tração elevador', 'sistema hidráulico elevador', 'sistema hidraulico elevador', 'elevador thyssen', 'elevador atlas schindler', 'elevador otis', 'elevador kone', 'elevador montele', 'elevador villarta', 'manutenção predial elevador'],
    'empresas de impermeabilização': ['impermeabilizacao', 'impermeabilização', 'impermeabilizante', 'manta asfaltica', 'manta asfáltica', 'empresa de impermeabilização', 'empresa de impermeabilizacao', 'serviços de impermeabilização', 'servicos de impermeabilizacao', 'impermeabilização de laje', 'impermeabilizacao de laje', 'impermeabilização de telhado', 'impermeabilizacao de telhado', 'impermeabilização de calha', 'impermeabilização de piscina', 'impermeabilizacao de piscina', 'impermeabilização de caixa d agua', 'impermeabilizacao de caixa d agua', 'impermeabilização de subsolo', 'impermeabilização de fachada', 'impermeabilizacao de fachada', 'impermeabilização de banheiro', 'impermeabilizacao de banheiro', 'impermeabilização de varanda', 'impermeabilização de muros', 'impermeabilização industrial', 'impermeabilização predial', 'impermeabilizacao predial', 'manta líquida', 'manta liquida', 'manta de pvc', 'manta epdm', 'argamassa polimérica', 'argamassa polimerica', 'cristalizante impermeabilizante', 'tratamento de infiltração', 'tratamento de infiltracao', 'reparo de infiltração', 'reparo de infiltracao', 'identificação de infiltração', 'identificacao de infiltracao', 'impermeabilizadora', 'aplicação de manta asfáltica', 'aplicacao de manta asfaltica'],
    'empresas de desentupimento': ['desentupimento', 'desentupidora', 'limpa fossa', 'limpa-fossa', 'caminhão limpa fossa', 'caminhao limpa fossa', 'empresa de desentupimento', 'serviços de desentupimento', 'servicos de desentupimento', 'desentupimento de pia', 'desentupimento de vaso sanitário', 'desentupimento de vaso sanitario', 'desentupimento de ralo', 'desentupimento de ralos', 'desentupimento de esgoto', 'desentupimento de tubulação', 'desentupimento de tubulacao', 'desentupimento de coluna', 'desentupimento residencial', 'desentupimento comercial', 'desentupimento industrial', 'desentupimento predial', 'desentupimento 24 horas', 'desentupimento 24h', 'desentupidora 24 horas', 'desentupidora 24h', 'limpeza de fossa séptica', 'limpeza de fossa septica', 'sucção de fossa', 'succao de fossa', 'caminhão a vácuo', 'caminhao a vacuo', 'hidrojateamento', 'hidrojateamento de tubulação', 'hidrojateamento esgoto', 'inspeção com câmera de tubulação', 'inspecao com camera de tubulacao', 'detecção de vazamentos', 'deteccao de vazamentos', 'detecção de entupimentos', 'limpeza de caixa de gordura', 'limpeza de caixa d agua desentupimento'],
    'lojas de produtos de limpeza': ['produtos de limpeza', 'limpeza', 'material de limpeza', 'casa da limpeza', 'mundo da limpeza', 'rei da limpeza', 'império da limpeza', 'loja de produtos de limpeza', 'casa dos produtos de limpeza', 'distribuidora de limpeza', 'distribuidora de produtos de limpeza', 'depósito de produtos de limpeza', 'deposito de produtos de limpeza', 'limpeza profissional', 'produtos de limpeza profissional', 'limpeza industrial', 'produtos de limpeza industrial', 'produtos para higienização', 'produtos para higienizacao', 'detergentes', 'desinfetantes', 'álcool líquido loja', 'alcool liquido loja', 'álcool em gel loja', 'cera loja', 'casa da cera', 'amaciantes loja', 'sabão líquido loja', 'sabao liquido loja', 'sabão em pó loja', 'sabao em po loja', 'água sanitária loja', 'agua sanitaria loja', 'limpa pisos', 'limpa vidros', 'multiuso loja', 'distribuidora de químicos para limpeza', 'fabricante de produtos de limpeza loja'],
    // ===== CLÍNICAS ESPECIALIZADAS =====
    'clínicas de dermatologia': ['clinica de dermatologia', 'clínica de dermatologia', 'clinicas de dermatologia', 'clínicas de dermatologia', 'dermatologista', 'dermatologistas', 'dermatologia clinica', 'dermatologia clínica', 'consultorio de dermatologia', 'consultório de dermatologia', 'dermatologia estetica', 'dermatologia estética', 'centro de dermatologia', 'centro dermatologico', 'centro dermatológico', 'clinica dermatologica', 'clínica dermatológica', 'clinicas dermatologicas', 'tratamento dermatologico', 'tratamento dermatológico', 'dermatologia avancada', 'dermatologia avançada', 'dermatologia clinica e cirurgica', 'dermatologia infantil', 'dermatologia pediatrica', 'dermatologia pediátrica', 'dermatologia oncologica', 'dermatologia oncológica', 'cirurgia dermatologica', 'cirurgia dermatológica', 'mapeamento de pintas dermatologia', 'biopsia de pele dermatologia', 'biópsia de pele dermatologia', 'tricologia dermatologia', 'tratamento de acne dermatologia', 'tratamento de psoriase dermatologia', 'tratamento de psoríase dermatologia', 'consulta dermatologica', 'consulta dermatológica', 'dermatologia preventiva', 'preenchimento dermatologia', 'botox dermatologia', 'laser dermatologia', 'crioterapia dermatologia', 'peeling dermatologia'],
    'clínicas de oftalmologia': ['clinica de oftalmologia', 'clínica de oftalmologia', 'clinicas de oftalmologia', 'clínicas de oftalmologia', 'oftalmologista', 'oftalmologistas', 'oculista', 'oculistas', 'centro oftalmologico', 'centro oftalmológico', 'centro de oftalmologia', 'consultorio oftalmologico', 'consultório oftalmológico', 'consulta oftalmologica', 'consulta oftalmológica', 'exames oftalmologicos', 'exames oftalmológicos', 'oftalmologia clinica', 'oftalmologia clínica', 'oftalmologia cirurgica', 'oftalmologia cirúrgica', 'cirurgia ocular', 'cirurgia refrativa', 'cirurgia de catarata', 'cirurgia a laser oftalmo', 'oftalmopediatria', 'oftalmologia infantil', 'oftalmologia pediatrica', 'oftalmologia pediátrica', 'mapeamento de retina', 'fundo de olho exame', 'topografia de cornea', 'topografia de córnea', 'paquimetria oftalmologia', 'gonioscopia oftalmologia', 'pressao intraocular oftalmologia', 'pressão intraocular oftalmologia', 'tratamento de glaucoma', 'tratamento de catarata', 'transplante de cornea oftalmologia', 'transplante de córnea oftalmologia', 'lentes de contato oftalmologia', 'oftalmologia clinica e cirurgica', 'centro oftalmologico avancado'],
    'clínicas de cardiologia': ['clinica de cardiologia', 'clínica de cardiologia', 'clinicas de cardiologia', 'clínicas de cardiologia', 'cardiologista', 'cardiologistas', 'cardiologia clinica', 'cardiologia clínica', 'consultorio de cardiologia', 'consultório de cardiologia', 'centro cardiologico', 'centro cardiológico', 'centro de cardiologia', 'cardiologia avancada', 'cardiologia avançada', 'cardiologia preventiva', 'cardiologia infantil', 'cardiologia pediatrica', 'cardiologia pediátrica', 'cardiologia clinica e intervencionista', 'cardiologia intervencionista clinica', 'eletrocardiograma cardiologia', 'ecocardiograma cardiologia', 'teste ergometrico cardiologia', 'teste ergométrico cardiologia', 'holter 24 horas cardiologia', 'mapa pressao arterial cardiologia', 'mapa pressão arterial cardiologia', 'mapa cardiologia', 'cintilografia miocardica cardiologia', 'cintilografia miocárdica cardiologia', 'angiotomografia coronaria cardiologia', 'angiotomografia coronária cardiologia', 'check up cardiologico', 'check-up cardiológico', 'avaliacao cardiologica pre-operatoria', 'avaliação cardiológica pré-operatória', 'tratamento de arritmia cardiologia', 'tratamento de hipertensao cardiologia', 'tratamento de hipertensão cardiologia', 'tratamento de insuficiencia cardiaca', 'reabilitacao cardiologica', 'reabilitação cardiológica', 'consulta cardiologica'],
    'clínicas de pediatria': ['clinica de pediatria', 'clínica de pediatria', 'clinicas de pediatria', 'clínicas de pediatria', 'pediatra', 'pediatras', 'pediatria', 'consultorio de pediatria', 'consultório de pediatria', 'consultorio pediatrico', 'consultório pediátrico', 'centro de pediatria', 'centro pediatrico', 'centro pediátrico', 'clinica pediatrica', 'clínica pediátrica', 'pediatria clinica', 'pediatria clínica', 'pediatria infantil', 'pediatra infantil', 'pediatria neonatal', 'neonatologia clinica', 'neonatologista', 'pediatria adolescentes', 'medicina do adolescente', 'puericultura', 'puericultor', 'consulta pediatrica', 'consulta pediátrica', 'pronto atendimento pediatrico', 'pronto atendimento pediátrico', 'urgencia pediatrica', 'urgência pediátrica', 'pediatria geral', 'pediatria especializada', 'gastropediatria', 'cardiopediatria', 'pneumopediatria', 'endocrinopediatria', 'pediatria comportamental', 'pediatria do desenvolvimento', 'clinica do bebe', 'clínica do bebê', 'clinica medica infantil', 'clínica médica infantil'],
    'clínicas de ginecologia': ['clinica de ginecologia', 'clínica de ginecologia', 'clinicas de ginecologia', 'clínicas de ginecologia', 'ginecologista', 'ginecologistas', 'ginecologia clinica', 'ginecologia clínica', 'consultorio de ginecologia', 'consultório de ginecologia', 'centro de ginecologia', 'clinica ginecologica', 'clínica ginecológica', 'ginecologia e obstetricia clinica', 'ginecologia e obstetrícia clínica', 'gineco obstetra clinica', 'gineco-obstetra clínica', 'ginecologia infantil clinica', 'ginecologia infantojuvenil', 'ginecologia adolescentes', 'ginecologia da mulher madura', 'climaterio ginecologia', 'climatério ginecologia', 'menopausa ginecologia', 'colposcopia ginecologia', 'papanicolau ginecologia', 'preventivo ginecologico', 'consulta ginecologica', 'consulta ginecológica', 'ultrassom ginecologico', 'ultrassom ginecológico', 'histeroscopia ginecologia', 'biopsia ginecologica', 'biópsia ginecológica', 'planejamento familiar ginecologia', 'reposicao hormonal ginecologia', 'reposição hormonal ginecologia', 'tratamento de endometriose ginecologia', 'tratamento de mioma ginecologia', 'tratamento de cistos ginecologia', 'tratamento de hpv ginecologia', 'pre natal ginecologia', 'pré-natal ginecologia', 'consulta pre-natal', 'consulta pré-natal', 'cirurgia ginecologica clinica', 'cirurgia ginecológica clínica'],
    'clínicas de ortopedia': ['clinica de ortopedia', 'clínica de ortopedia', 'clinicas de ortopedia', 'clínicas de ortopedia', 'ortopedista', 'ortopedistas', 'ortopedia', 'ortopedia e traumatologia', 'consultorio de ortopedia', 'consultório de ortopedia', 'centro ortopedico', 'centro ortopédico', 'centro de ortopedia', 'clinica ortopedica', 'clínica ortopédica', 'ortopedia clinica', 'ortopedia clínica', 'ortopedia esportiva', 'medicina esportiva ortopedia', 'ortopedia infantil', 'ortopedia pediatrica', 'ortopedia pediátrica', 'cirurgia ortopedica', 'cirurgia ortopédica', 'cirurgia de joelho', 'cirurgia de quadril', 'cirurgia de coluna ortopedia', 'cirurgia de coluna ortopédica', 'cirurgia de ombro ortopedia', 'cirurgia da mao', 'cirurgia da mão', 'cirurgia do pe e tornozelo', 'cirurgia do pé e tornozelo', 'traumatologia clinica', 'traumatologia clínica', 'consulta ortopedica', 'consulta ortopédica', 'tratamento de fraturas', 'tratamento de hernia de disco', 'tratamento de hérnia de disco', 'tratamento de tendinite', 'reabilitacao ortopedica', 'reabilitação ortopédica', 'ortopedia oncologica', 'ortopedia oncológica', 'medicina do esporte clinica'],
    'clínicas de neurologia': ['clinica de neurologia', 'clínica de neurologia', 'clinicas de neurologia', 'clínicas de neurologia', 'neurologista', 'neurologistas', 'neurologia clinica', 'neurologia clínica', 'consultorio de neurologia', 'consultório de neurologia', 'centro de neurologia', 'centro neurologico', 'centro neurológico', 'clinica neurologica', 'clínica neurológica', 'neurologia infantil clinica', 'neurologia infantil clínica', 'neuropediatra', 'neuropediatria', 'neurologia pediatrica', 'neurologia pediátrica', 'neurologia adulto', 'neurologia adultos', 'tratamento de epilepsia neurologia', 'tratamento de cefaleia neurologia', 'tratamento de cefaléia neurologia', 'tratamento de enxaqueca neurologia', 'tratamento de avc neurologia', 'tratamento de parkinson neurologia', 'tratamento de alzheimer neurologia', 'tratamento de esclerose multipla', 'tratamento de esclerose múltipla', 'eletroencefalograma neurologia', 'eletroneuromiografia neurologia', 'consulta neurologica', 'consulta neurológica', 'avaliacao cognitiva neurologia', 'avaliação cognitiva neurologia', 'neurologia clinica e cirurgica', 'cirurgia neurologica', 'cirurgia neurológica', 'distubios do sono neurologia', 'distúrbios do sono neurologia', 'doencas neurologicas tratamento', 'doenças neurológicas tratamento', 'tratamento de tonturas neurologia', 'neurologia clinica especializada'],
    'clínicas de radiologia': ['clinica de radiologia', 'clínica de radiologia', 'radiologia', 'centro de radiologia', 'centro radiologico', 'centro radiológico', 'radiologia clinica', 'radiologia clínica', 'raio x', 'raio-x', 'rx', 'radiografia', 'radiografias', 'tomografia', 'tomografia computadorizada', 'tc', 'ressonancia', 'ressonância', 'ressonancia magnetica', 'ressonância magnética', 'rm', 'ultrassonografia', 'ultrassom', 'ecografia', 'mamografia', 'densitometria ossea', 'densitometria óssea', 'angiografia', 'fluoroscopia', 'pet ct', 'pet-ct', 'medicina diagnostica', 'medicina diagnóstica', 'diagnostico por imagem radiologia', 'diagnóstico por imagem radiologia', 'radiologia odontologica', 'radiologia odontológica', 'radiologia veterinaria', 'radiologia veterinária', 'radiologia intervencionista', 'centro de imagem', 'centro de imagens', 'imagem diagnostica', 'imagem diagnóstica'],
    'clínicas de harmonização facial': ['harmonizacao facial', 'harmonização facial', 'harmonizacao orofacial', 'harmonização orofacial', 'estetica facial', 'estética facial', 'estetica avancada facial', 'estética avançada facial', 'botox', 'aplicacao de botox', 'aplicação de botox', 'toxina botulinica', 'toxina botulínica', 'preenchimento facial', 'preenchimento labial', 'acido hialuronico', 'ácido hialurônico', 'bichectomia', 'rinomodelacao', 'rinomodelação', 'lipo de papada', 'fios de pdo', 'fios de sustentacao', 'fios de sustentação', 'lifting facial nao cirurgico', 'lifting facial não cirúrgico', 'peeling facial', 'microagulhamento', 'jato de plasma', 'plasma jet', 'mesoterapia facial', 'skinbooster', 'skin booster', 'bioestimulador de colageno', 'bioestimulador de colágeno', 'sculptra', 'radiesse', 'limpeza de pele facial', 'estetica orofacial', 'clinica de estetica facial', 'clínica de estética facial', 'clinica de harmonizacao', 'clínica de harmonização', 'biomedicina estetica', 'biomedicina estética'],
    'clínicas de reprodução humana': ['reproducao humana', 'reprodução humana', 'clinica de reproducao humana', 'clínica de reprodução humana', 'fertilidade', 'clinica de fertilidade', 'clínica de fertilidade', 'centro de fertilidade', 'centro de reproducao assistida', 'centro de reprodução assistida', 'reproducao assistida', 'reprodução assistida', 'inseminacao artificial', 'inseminação artificial', 'inseminacao intrauterina', 'fertilizacao in vitro', 'fertilização in vitro', 'fiv', 'fiv icsi', 'icsi', 'congelamento de ovulos', 'congelamento de óvulos', 'congelamento de embrioes', 'congelamento de embriões', 'congelamento de semen', 'congelamento de sêmen', 'doacao de ovulos', 'doação de óvulos', 'doacao de semen', 'doação de sêmen', 'banco de semen', 'banco de sêmen', 'tratamento de infertilidade', 'medicina reprodutiva', 'embriologia clinica', 'embriologia clínica', 'andrologia', 'consulta fertilidade', 'tratamento para engravidar', 'baby planning', 'planejamento reprodutivo'],
    'clínicas de cirurgia plástica': ['cirurgia plastica', 'cirurgia plástica', 'cirurgiao plastico', 'cirurgião plástico', 'cirurgioes plasticos', 'cirurgiões plásticos', 'plastica', 'plástica', 'clinica de cirurgia plastica', 'clínica de cirurgia plástica', 'centro de cirurgia plastica', 'centro de cirurgia plástica', 'cirurgia estetica', 'cirurgia estética', 'cirurgia plastica estetica', 'cirurgia plástica estética', 'cirurgia plastica reparadora', 'cirurgia plástica reparadora', 'lipoaspiracao', 'lipoaspiração', 'lipo lad', 'mamoplastia', 'mamoplastia de aumento', 'mamoplastia redutora', 'mastopexia', 'silicone mamario', 'silicone mamário', 'protese de silicone', 'prótese de silicone', 'abdominoplastia', 'mini abdominoplastia', 'rinoplastia', 'rinoseptoplastia', 'blefaroplastia', 'otoplastia', 'lifting facial', 'ritidoplastia', 'gluteoplastia', 'gluteoplastia com protese', 'gluteoplastia com prótese', 'lipoenxertia', 'cirurgia pos bariatrica', 'cirurgia pós-bariátrica', 'cirurgia intima', 'cirurgia íntima'],
    'centros de reabilitação': ['centro de reabilitacao', 'centro de reabilitação', 'centros de reabilitacao', 'centros de reabilitação', 'reabilitacao', 'reabilitação', 'reabilitacao fisica', 'reabilitação física', 'reabilitacao motora', 'reabilitação motora', 'reabilitacao neurologica', 'reabilitação neurológica', 'reabilitacao ortopedica', 'reabilitação ortopédica', 'reabilitacao cardiaca', 'reabilitação cardíaca', 'reabilitacao pulmonar', 'reabilitação pulmonar', 'reabilitacao geriatrica', 'reabilitação geriátrica', 'reabilitacao infantil', 'reabilitação infantil', 'reabilitacao pediatrica', 'reabilitação pediátrica', 'fisioterapia clinica', 'fisioterapia clínica', 'fisioterapia neurologica', 'fisioterapia neurológica', 'fisioterapia ortopedica', 'fisioterapia ortopédica', 'fisioterapia esportiva', 'fisioterapia respiratoria', 'fisioterapia respiratória', 'terapia ocupacional', 'centro de terapia ocupacional', 'fonoaudiologia clinica', 'fonoaudiologia clínica', 'rpg postural', 'pilates clinico', 'pilates clínico', 'hidroterapia', 'centro de hidroterapia', 'centro de avc reabilitacao', 'reabilitacao pos avc', 'reabilitação pós avc', 'reabilitacao pos cirurgica', 'reabilitação pós-cirúrgica'],
    'centros de hemodiálise': ['hemodialise', 'hemodiálise', 'centro de hemodialise', 'centro de hemodiálise', 'centros de hemodialise', 'centros de hemodiálise', 'clinica de hemodialise', 'clínica de hemodiálise', 'unidade de hemodialise', 'unidade de hemodiálise', 'dialise', 'diálise', 'dialise peritoneal', 'diálise peritoneal', 'tratamento renal substitutivo', 'nefrologia', 'nefrologista', 'clinica de nefrologia', 'clínica de nefrologia', 'doenca renal cronica', 'doença renal crônica', 'drc', 'insuficiencia renal cronica', 'insuficiência renal crônica', 'transplante renal', 'pre dialise', 'pré-diálise', 'tratamento dialítico', 'centro de tratamento renal', 'unidade renal', 'fistula arteriovenosa', 'fístula arteriovenosa', 'cateter para dialise', 'cateter para diálise', 'maquina de hemodialise', 'máquina de hemodiálise', 'centro de dialise', 'centro de diálise', 'unidade de dialise', 'unidade de diálise', 'satelite de dialise', 'satélite de diálise', 'centro renal', 'clinica renal', 'clínica renal', 'fresenius', 'baxter dialise'],
    'centros de diagnóstico por imagem': ['diagnostico por imagem', 'diagnóstico por imagem', 'centro de diagnostico por imagem', 'centro de diagnóstico por imagem', 'centro diagnostico', 'centro diagnóstico', 'medicina diagnostica', 'medicina diagnóstica', 'imagem diagnostica', 'imagem diagnóstica', 'clinica de imagem', 'clínica de imagem', 'centro de imagem', 'centro de imagens', 'ultrassom', 'ultrassonografia', 'ecografia', 'doppler', 'eco doppler', 'tomografia', 'tomografia computadorizada', 'tc', 'ressonancia magnetica', 'ressonância magnética', 'rm', 'mamografia', 'mamografia digital', 'densitometria ossea', 'densitometria óssea', 'raio x', 'raio-x', 'rx', 'radiografia digital', 'pet ct', 'pet-ct', 'pet scan', 'angiotomografia', 'colangiorressonancia', 'colangiorressonância', 'sialografia', 'urografia', 'mielografia', 'radiologia intervencionista', 'biopsia guiada por imagem', 'biópsia guiada por imagem', 'punch biopsy guiada', 'centro radiologico', 'centro radiológico', 'fleury imagem', 'dasa imagem'],
    'centros de medicina nuclear': ['medicina nuclear', 'centro de medicina nuclear', 'centros de medicina nuclear', 'clinica de medicina nuclear', 'clínica de medicina nuclear', 'cintilografia', 'cintilografia ossea', 'cintilografia óssea', 'cintilografia miocardica', 'cintilografia miocárdica', 'cintilografia renal', 'cintilografia tireoidiana', 'pet ct', 'pet-ct', 'pet scan', 'pet ct oncologico', 'pet ct oncológico', 'gallio 68', 'gálio 68', 'fdg pet', 'iodo radioativo', 'iodoterapia', 'tratamento com iodo radioativo', 'radioiodoterapia', 'spect', 'spect ct', 'medicina nuclear cardiologica', 'medicina nuclear cardiológica', 'medicina nuclear oncologica', 'medicina nuclear oncológica', 'medicina nuclear endocrinologica', 'medicina nuclear endocrinológica', 'radiofarmaco', 'radiofármaco', 'radiofarmacia', 'radiofarmácia', 'iodo 131', 'tecnecio 99m', 'tecnécio 99m', 'galio 67', 'gálio 67', 'cintilografia paratireoidiana', 'cintilografia pulmonar', 'medicina nuclear neurologica', 'medicina nuclear neurológica'],
    'centros de radioterapia': ['radioterapia', 'centro de radioterapia', 'centros de radioterapia', 'clinica de radioterapia', 'clínica de radioterapia', 'unidade de radioterapia', 'oncologia clinica', 'oncologia clínica', 'oncologia radioterapica', 'oncologia radioterápica', 'radio oncologia', 'radio-oncologia', 'tratamento de cancer', 'tratamento de câncer', 'tratamento oncologico', 'tratamento oncológico', 'tratamento radioterapico', 'tratamento radioterápico', 'radioterapia conformacional', 'radioterapia 3d', 'imrt', 'igrt', 'radioterapia modulada', 'vmat', 'arc therapy', 'sbrt', 'radioterapia estereotaxica', 'radioterapia estereotáxica', 'radiocirurgia', 'gamma knife', 'cyber knife', 'cyberknife', 'braquiterapia', 'braquiterapia ginecologica', 'braquiterapia ginecológica', 'braquiterapia prostatica', 'braquiterapia prostática', 'acelerador linear', 'aparelho de radioterapia', 'simulacao radioterapia', 'simulação radioterapia', 'centro oncologico radioterapia', 'centro oncológico radioterapia', 'instituto de oncologia radioterapia', 'instituto do cancer radioterapia'],
    'centros médicos': ['centro medico', 'centro médico', 'centros medicos', 'centros médicos', 'policlinica', 'policlínica', 'policlinicas', 'policlínicas', 'clinica medica', 'clínica médica', 'clinicas medicas', 'clínicas médicas', 'clinica geral', 'clínica geral', 'centro de saude', 'centro de saúde', 'centro clinico', 'centro clínico', 'centro de especialidades medicas', 'centro de especialidades médicas', 'consultorio medico', 'consultório médico', 'consultorios medicos', 'consultórios médicos', 'clinica de especialidades', 'clínica de especialidades', 'centro medico especializado', 'centro médico especializado', 'centro multidisciplinar de saude', 'instituto medico', 'instituto médico', 'medical center', 'casa de saude', 'casa de saúde', 'unidade de saude', 'unidade de saúde', 'ambulatorio medico', 'ambulatório médico', 'centro de pronto atendimento', 'pronto atendimento medico', 'pronto atendimento médico', 'upa privada', 'centro medico empresarial', 'centro médico empresarial', 'centro medico hospitalar', 'centro médico hospitalar'],
    'dentistas e consultórios odontológicos': ['dentista', 'dentistas', 'consultorio odontologico', 'consultório odontológico', 'consultorios odontologicos', 'consultórios odontológicos', 'odontologia', 'odontologista', 'cirurgiao dentista', 'cirurgião dentista', 'clinica odontologica', 'clínica odontológica', 'clinicas odontologicas', 'clínicas odontológicas', 'centro odontologico', 'centro odontológico', 'odontologia geral', 'odontologia estetica', 'odontologia estética', 'estetica dental', 'estética dental', 'lentes de contato dental', 'facetas dentais', 'facetas de porcelana', 'clareamento dental', 'protese dentaria', 'prótese dentária', 'implante dentario', 'implante dentário', 'implantodontia', 'implantodontista', 'ortodontia', 'ortodontista', 'aparelho ortodontico', 'aparelho ortodôntico', 'aparelho invisivel', 'aparelho invisível', 'invisalign', 'odontopediatria', 'odontopediatra', 'endodontia', 'endodontista', 'tratamento de canal', 'periodontia', 'periodontista', 'cirurgia bucomaxilofacial', 'odontologia preventiva', 'odontologia digital', 'centro odontologico premium', 'centro odontológico premium', 'odontologia familiar'],
    'próteses dentárias': ['protese dentaria', 'prótese dentária', 'proteses dentarias', 'próteses dentárias', 'laboratorio de protese dentaria', 'laboratório de prótese dentária', 'laboratorio dental', 'laboratório dental', 'laboratorio de protese', 'laboratório de prótese', 'protetico dental', 'protético dental', 'protetico dentario', 'protético dentário', 'tecnico em protese dentaria', 'técnico em prótese dentária', 'protese fixa', 'prótese fixa', 'protese movel', 'prótese móvel', 'protese total', 'prótese total', 'protese parcial', 'prótese parcial', 'protese sobre implante', 'prótese sobre implante', 'dentadura', 'dentaduras', 'protese flexivel', 'prótese flexível', 'protese de porcelana', 'prótese de porcelana', 'protese ceramica', 'prótese cerâmica', 'protese em resina', 'prótese em resina', 'protese metaloceramica', 'prótese metalocerâmica', 'protese zirconia', 'prótese zircônia', 'lentes de contato dental laboratorio', 'facetas laboratorio dental', 'cad cam dental', 'cad-cam odontologico', 'protese provisoria', 'prótese provisória', 'fluxo digital odontologico', 'fluxo digital odontológico'],
    'distribuidoras de produtos odontológicos': ['produtos odontologicos', 'produtos odontológicos', 'material odontologico', 'material odontológico', 'materiais odontologicos', 'materiais odontológicos', 'dental', 'distribuidora dental', 'distribuidora odontologica', 'distribuidora odontológica', 'distribuidor dental', 'distribuidor odontologico', 'distribuidor odontológico', 'distribuidora de produtos odontologicos', 'distribuidora de produtos odontológicos', 'distribuidor de produtos odontologicos', 'distribuidor de produtos odontológicos', 'distribuidores de produtos odontologicos', 'distribuidores de produtos odontológicos', 'distribuidoras de produtos odontologicos', 'distribuidoras de produtos odontológicos', 'fornecedor odontologico', 'fornecedor odontológico', 'atacado odontologico', 'atacado odontológico', 'comercio de produtos odontologicos', 'comércio de produtos odontológicos', 'dental supply', 'dental shop', 'casa do dentista', 'mundo dental', 'rei dental', 'centro dental', 'instrumental odontologico', 'instrumental odontológico', 'consumiveis odontologicos', 'consumíveis odontológicos', 'equipamentos odontologicos', 'equipamentos odontológicos', 'descartaveis odontologicos', 'descartáveis odontológicos', 'dental cremer', 'dental speed', 'sou dental', 'dabi atlante distribuidora'],

    // ===== INDÚSTRIAS FALTANTES =====
    'indústrias de conservas': ['industria de conservas', 'indústria de conservas', 'fabrica de conservas', 'fábrica de conservas', 'conservas', 'fabricante de conservas', 'industria de palmito', 'indústria de palmito', 'fabrica de palmito', 'industria de picles', 'indústria de picles', 'fabrica de picles', 'industria de azeitonas', 'indústria de azeitonas', 'industria de pepino em conserva', 'industria de milho em conserva', 'industria de ervilha em conserva', 'industria de cogumelos em conserva', 'industria de pimentas em conserva', 'industria de alcaparras', 'industria de tomate seco', 'industria de tomate em conserva', 'industria de atum em conserva', 'industria de sardinha em conserva', 'industria de pescados em conserva', 'industria de carne em conserva', 'industria de doces em calda', 'industria de geleias', 'indústria de geléias', 'fabrica de geleias', 'industria de compotas', 'industria de frutas em calda', 'industria de molhos em conserva', 'industria de antepastos', 'industria de patê', 'industria de pate', 'envase de conservas', 'industria de vegetais em conserva', 'industria de pimentao em conserva', 'indústria de pimentão em conserva', 'fabrica de conservas vegetais', 'industria de palmito pupunha'],
    'indústrias de massas': ['industria de massas', 'indústria de massas', 'fabrica de massas', 'fábrica de massas', 'macarrao', 'macarrão', 'massas alimenticias', 'massas alimentícias', 'fabricante de macarrao', 'fabricante de macarrão', 'industria de macarrao', 'industria de macarrão', 'industria de massa fresca', 'industria de massa seca', 'fabrica de massa fresca', 'fabrica de lasanha', 'industria de lasanha', 'indústria de lasanha', 'industria de nhoque', 'indústria de nhoque', 'industria de ravioli', 'industria de capeletti', 'industria de talharim', 'industria de espaguete', 'industria de penne', 'industria de fettuccine', 'industria de massas frescas refrigeradas', 'industria de massa para pastel', 'industria de massa para pizza', 'industria de massas instantaneas', 'indústria de massas instantâneas', 'industria de macarrao instantaneo', 'fabrica de salgados massa', 'industria de pasteis', 'industria de yakisoba', 'industria de massa congelada', 'industria alimenticia massas', 'indústria alimentícia massas', 'massas pre-cozidas'],
    'indústrias de temperos e condimentos': ['industria de temperos', 'indústria de temperos', 'industria de condimentos', 'indústria de condimentos', 'fabrica de temperos', 'fábrica de temperos', 'fabrica de condimentos', 'fabricante de temperos', 'fabricante de condimentos', 'industria de especiarias', 'indústria de especiarias', 'industria de molhos', 'indústria de molhos', 'industria de pimentas', 'indústria de pimentas', 'industria de temperos secos', 'industria de temperos liquidos', 'industria de temperos prontos', 'industria de temperos artesanais', 'envase de temperos', 'industria de oregano', 'industria de pimenta do reino', 'industria de cominho', 'industria de pimenta calabresa', 'industria de pimenta caiena', 'industria de paprica', 'industria de páprica', 'industria de curry', 'industria de açafrão', 'industria de canela em po', 'industria de cravo da india', 'industria de noz moscada', 'industria de mostarda', 'industria de ketchup', 'industria de maionese', 'industria de molho ingles', 'industria de molho de pimenta', 'industria de molho shoyu', 'industria de molho barbecue', 'industria de tempero baiano', 'industria de tempero verde', 'industria de chimichurri', 'industria de sazonadores', 'industria de mix de temperos', 'industria de blends de especiarias', 'industria de tempero para churrasco'],
    'indústrias de molhos': ['industria de molhos', 'indústria de molhos', 'fabrica de molhos', 'fábrica de molhos', 'molhos', 'fabricante de molhos', 'industria de ketchup', 'indústria de ketchup', 'fabrica de ketchup', 'industria de maionese', 'indústria de maionese', 'fabrica de maionese', 'industria de mostarda', 'indústria de mostarda', 'fabrica de mostarda', 'industria de molho de tomate', 'industria de molho shoyu', 'indústria de molho shoyu', 'industria de molho ingles', 'industria de molho inglês', 'industria de molho barbecue', 'industria de molho de pimenta', 'industria de molho branco', 'industria de molho de salada', 'industria de molhos prontos', 'industria de molhos industriais', 'indústria de molhos industriais', 'fabricante de catchup', 'industria de pesto', 'indústria de pesto', 'industria de molho para macarrao', 'industria de molho para massa', 'industria de molho para churrasco', 'industria de molho de soja', 'industria de extrato de tomate', 'industria de polpa de tomate', 'industria de tempero liquido', 'industria de molho gourmet', 'industria de molho artesanal', 'envase de molhos', 'envasadora de molhos', 'industria food service molhos'],
    'indústrias de sorvetes': ['industria de sorvetes', 'indústria de sorvetes', 'fabrica de sorvetes', 'fábrica de sorvetes', 'fabricante de sorvete', 'fabricante de sorvetes', 'industria sorveteira', 'indústria sorveteira', 'sorvetes industriais', 'industria de gelados', 'indústria de gelados', 'industria de picoles', 'indústria de picolés', 'fabrica de picoles', 'fábrica de picolés', 'industria de gelato', 'industria de paletas', 'fabrica de gelato', 'fábrica de gelato', 'producao de sorvetes', 'produção de sorvetes', 'industria de sobremesas geladas', 'indústria de sobremesas geladas', 'industria de iogurte gelado', 'sorvete industrializado', 'industria de sorvete em massa', 'indústria de sorvete em massa', 'sorvete a granel', 'industria de sorvete soft', 'envase de sorvetes', 'industria de potes de sorvete', 'fabrica de potes de sorvete', 'industria de calda para sorvete', 'industria de cobertura para sorvete', 'industria de base para sorvete', 'industria de premix sorvete'],
    'indústrias de chocolates': ['industria de chocolates', 'indústria de chocolates', 'fabrica de chocolates', 'fábrica de chocolates', 'chocolate', 'chocolateria industrial', 'cacau', 'bombom', 'bombons', 'trufas', 'achocolatado', 'cobertura de chocolate', 'chocolate em barra', 'tabletes de chocolate', 'chocolate artesanal', 'confeitaria de chocolate', 'cacau em po', 'cacau em pó', 'nibs de cacau', 'manteiga de cacau', 'gotas de chocolate', 'industria de cacau', 'indústria de cacau', 'fabricante de chocolate', 'industria de bombons', 'indústria de bombons', 'industria de trufas', 'industria de pascoa', 'indústria de páscoa', 'ovos de pascoa', 'ovos de páscoa', 'industria de chocolate fino', 'industria de chocolate ao leite', 'industria de chocolate amargo', 'industria de chocolate branco', 'industria de cobertura fracionada', 'industria de wafer de chocolate', 'industria de barras de chocolate'],
    'indústrias de barrinhas de cereal': ['industria de barrinhas', 'fabrica de barrinhas', 'barrinhas de cereal', 'barra de cereal', 'barra de cereais', 'barras de cereal', 'barra proteica', 'barrinhas proteicas', 'barra energetica', 'barrinhas energeticas', 'snack saudavel', 'barra de frutas', 'barra de nuts', 'granola em barra', 'cereal em barra', 'fabrica de barras', 'barra proteica fabrica', 'barra energetica industria', 'snacks saudaveis industria', 'barra energetica fabrica', 'snacks saudaveis fabrica', 'cereal em barra fabrica'],
    'indústrias de balas e guloseimas': ['industria de balas', 'indústria de balas', 'fabrica de balas', 'fábrica de balas', 'guloseimas', 'confeitos', 'industria de doces', 'indústria de doces', 'fabrica de doces', 'fábrica de doces', 'industria de chicletes', 'indústria de chicletes', 'fabrica de chicletes', 'industria de pirulito', 'indústria de pirulito', 'fabrica de pirulito', 'industria de jujuba', 'fabrica de jujuba', 'industria de caramelo', 'indústria de caramelo', 'fabrica de caramelo', 'industria de pao de mel', 'indústria de pão de mel', 'industria de marshmallow', 'indústria de marshmallow', 'fabrica de marshmallow', 'industria de gomas', 'fabrica de gomas', 'industria de balas duras', 'industria de balas mastigaveis', 'industria de doces finos', 'industria de paçoca', 'industria de pe de moleque', 'industria de pé de moleque', 'industria confeiteira', 'indústria confeiteira', 'fabricante de balas', 'fabricante de doces'],
    'indústrias de salgadinhos': ['industria de salgadinhos', 'indústria de salgadinhos', 'fabrica de salgadinhos', 'fábrica de salgadinhos', 'salgadinhos', 'fabricante de salgadinhos', 'industria de chips', 'indústria de chips', 'fabrica de chips', 'industria de batata frita', 'fabrica de batata frita', 'industria de snacks', 'indústria de snacks', 'fabrica de snacks', 'industria de salgadinhos extrusados', 'industria de salgadinhos de milho', 'industria de salgadinhos de batata', 'industria de pipocas industrializadas', 'fabrica de pipoca pronta', 'industria de salgados industriais', 'indústria de salgados industriais', 'industria de torradinhas', 'industria de petiscos industriais', 'industria de salgadinhos a base de farinha', 'industria de cheetos', 'industria de doritos', 'industria de fandangos', 'industria de aperitivos salgados', 'industria de salgadinhos de queijo', 'industria de salgadinhos saudaveis', 'industria de salgadinhos zero', 'industria de salgadinhos light', 'industria de salgadinhos de soja', 'industria de salgadinhos integrais', 'industria de salgadinho de bacon', 'industria de chips de mandioca', 'industria de chips de batata doce', 'industria de chips de banana', 'industria de salgadinhos para bar'],
    'indústrias de café': ['industria de cafe', 'indústria de café', 'fabrica de cafe', 'fábrica de café', 'torrefadora', 'torrefacao de cafe', 'torrefação de café', 'torrefadora de cafe', 'torrefadora de café', 'industria de cafe torrado', 'industria de cafe moido', 'industria de café moído', 'industria de cafe soluvel', 'indústria de café solúvel', 'fabricante de cafe', 'industria cafeeira', 'indústria cafeeira', 'envase de cafe', 'envase de café', 'beneficiamento de cafe', 'beneficiamento de café', 'industria de capsulas de cafe', 'indústria de cápsulas de café', 'fabrica de capsulas de cafe', 'industria de cafe expresso', 'industria de cafe gourmet', 'industria de cafe especial', 'industria de cafe verde', 'indústria de café verde', 'exportadora de cafe', 'industria de descafeinado', 'industria de blend de cafe', 'industria de cafe organico', 'indústria de café orgânico', 'cooperativa de cafe industria', 'industria de cafe arabica', 'indústria de café arábica', 'industria de cafe conilon', 'industria de cafe robusta'],
    'indústrias de sucos e polpas': ['industria de sucos', 'indústria de sucos', 'industria de polpas', 'indústria de polpas', 'fabrica de sucos', 'fábrica de sucos', 'fabrica de polpas', 'fábrica de polpas', 'industria de polpa de fruta', 'indústria de polpa de fruta', 'fabricante de sucos', 'fabricante de polpas', 'industria de sucos naturais', 'industria de sucos integrais', 'industria de sucos concentrados', 'industria de polpa congelada', 'industria de polpa de acai', 'indústria de polpa de açaí', 'industria de acai', 'indústria de açaí', 'industria de nectar', 'indústria de néctar', 'industria de refresco', 'industria de bebida de fruta', 'envasadora de sucos', 'envase de sucos', 'industria de polpa de cupuacu', 'industria de polpa de cupuaçu', 'industria de polpa de manga', 'industria de polpa de maracuja', 'indústria de polpa de maracujá', 'industria de polpa de morango', 'industria de polpa de abacaxi', 'industria de polpa de goiaba', 'industria de polpa de caja', 'fabrica de suco de uva', 'industria de suco prensado a frio', 'industria de sucos detox', 'industria de sucos engarrafados', 'industria de polpa industrial', 'industria de polpa congelada artesanal', 'envasadora de polpa de fruta'],
    'indústrias de água mineral': ['industria de agua mineral', 'indústria de água mineral', 'fabrica de agua mineral', 'fábrica de água mineral', 'engarrafadora de agua', 'engarrafadora de água', 'envase de agua mineral', 'envase de água mineral', 'industria de agua', 'indústria de água', 'fabricante de agua mineral', 'fabricante de água mineral', 'mina de agua', 'mina de água', 'fonte de agua mineral', 'fonte de água mineral', 'agua mineral natural', 'água mineral natural', 'agua gaseificada', 'água gaseificada', 'industria de bebidas nao alcoolicas', 'indústria de bebidas não alcoólicas', 'envasadora de agua', 'industria de garrafao 20l', 'indústria de garrafão 20l', 'fabrica de galao de agua', 'distribuidora industria agua', 'fonte mineral', 'agua de fonte', 'água de fonte', 'industria envasadora', 'industria de pet agua mineral', 'fabrica de pet agua mineral', 'agua de manancial', 'água de manancial', 'industria de agua alcalina', 'industria de agua com gas', 'industria de agua sem gas', 'envase de agua engarrafada'],
    'indústrias de refrigerantes': ['industria de refrigerantes', 'indústria de refrigerantes', 'fabrica de refrigerantes', 'fábrica de refrigerantes', 'fabricante de refrigerantes', 'industria de bebidas refrigerantes', 'envasadora de refrigerantes', 'envazadora de refrigerantes', 'engarrafadora de refrigerantes', 'fabrica de guarana', 'fábrica de guaraná', 'fabrica de cola', 'industria de soft drinks', 'soft drinks fabrica', 'industria de bebidas gaseificadas', 'indústria de bebidas gaseificadas', 'fabrica de tubaina', 'fábrica de tubaína', 'industria de refrigerante regional', 'fabrica de refrigerante artesanal', 'industria de bebidas nao alcoolicas', 'indústria de bebidas não alcoólicas', 'industria refrigerantes pet', 'fabrica de refrigerantes pet', 'industria de refrigerantes em lata', 'fabrica de refrigerantes em lata', 'fabricante de bebida gaseificada', 'industria refrigerantes pequenos rotulos', 'engarrafamento de refrigerantes', 'envase de refrigerantes', 'industria refrigerantes nordeste', 'industria refrigerantes sul', 'industria refrigerantes norte', 'industria de bebidas gasosas', 'fabrica de bebidas gasosas', 'producao industrial refrigerantes', 'produção industrial refrigerantes', 'unidade fabril refrigerantes', 'planta industrial refrigerantes'],
    'indústrias de cervejas': ['industria de cervejas', 'indústria de cervejas', 'fabrica de cervejas', 'fábrica de cervejas', 'cervejaria industrial', 'cervejaria', 'fabricante de cerveja', 'industria cervejeira', 'indústria cervejeira', 'cervejaria artesanal', 'fabrica de chopp', 'fábrica de chopp', 'industria de chopp', 'industria de cerveja artesanal', 'indústria de cerveja artesanal', 'micro cervejaria', 'microcervejaria', 'cervejaria craft', 'industria de cerveja sem alcool', 'indústria de cerveja sem álcool', 'industria de cerveja pilsen', 'industria de cerveja ipa', 'industria de cerveja stout', 'envasadora de cerveja', 'envase de cerveja', 'engarrafadora de cerveja', 'industria de cerveja em lata', 'industria de cerveja em garrafa', 'industria de cerveja em barril', 'fabrica de barris de cerveja', 'cervejaria de luxo', 'cervejaria de festival', 'industria de cerveja saborizada', 'industria de bebidas alcoolicas cerveja', 'indústria de bebidas alcoólicas cerveja', 'fabricante de chopp artesanal', 'industria de cerveja organica', 'indústria de cerveja orgânica', 'fabrica de extrato de malte'],
    'indústrias de cachaça': ['industria de cachaca', 'indústria de cachaça', 'fabrica de cachaca', 'fábrica de cachaça', 'engenho de cachaca', 'engenho de cachaça', 'alambique', 'alambiques', 'destilaria', 'destilarias', 'destilaria de cachaca', 'destilaria artesanal', 'cachaca artesanal', 'cachaça artesanal', 'cachaca premium', 'cachaça premium', 'cachaca envelhecida', 'cachaça envelhecida', 'aguardente', 'aguardente de cana', 'producao de cachaca', 'produção de cachaça', 'fabricante de cachaca', 'fabricante de cachaça', 'industria de aguardente', 'indústria de aguardente', 'engenho', 'engenho artesanal', 'cachacaria industrial', 'cachaçaria industrial', 'industria sucroalcooleira', 'indústria sucroalcooleira', 'industria de destilados', 'indústria de destilados', 'engenho de cana', 'industria de bebidas destiladas', 'envasadora de cachaca', 'envase de cachaca'],
    'indústrias de colchões': ['industria de colchoes', 'indústria de colchões', 'fabrica de colchoes', 'fábrica de colchões', 'colchao', 'colchão', 'colchoes', 'colchões', 'fabricante de colchoes', 'industria de espumas', 'indústria de espumas', 'industria de molas para colchao', 'indústria de molas para colchão', 'industria de colchao de mola', 'industria de colchao de espuma', 'industria de colchao de molejo', 'industria de colchao de latex', 'indústria de colchão de látex', 'industria de colchao king size', 'industria de colchao queen size', 'industria de colchao de casal', 'industria de colchao de solteiro', 'industria de colchao infantil', 'industria de colchao ortopedico', 'indústria de colchão ortopédico', 'industria de colchao para bebe', 'industria de travesseiros', 'industria de almofadas', 'industria de cama box', 'industria de bases para cama', 'industria de estrados', 'industria de molejo', 'industria de espuma poliuretano', 'industria de capas de colchao', 'indústria de capas de colchão', 'industria de protetores de colchao', 'industria de cama box bau', 'industria de colchoes hoteleiros', 'industria de colchoes premium', 'industria de espumas tecnicas'],
    'indústrias de estofados': ['industria de estofados', 'indústria de estofados', 'fabrica de estofados', 'fábrica de estofados', 'estofados', 'estofaria industrial', 'fabricante de estofados', 'industria de sofas', 'indústria de sofás', 'fabrica de sofas', 'fábrica de sofás', 'industria de poltronas', 'indústria de poltronas', 'fabrica de poltronas', 'industria de cadeiras estofadas', 'industria de moveis estofados', 'indústria de móveis estofados', 'industria de estofamento automotivo', 'industria de estofados sob medida', 'industria de espumas para estofados', 'industria de couro para estofados', 'indústria de couro para estofados', 'industria de tecidos para estofados', 'industria de bancos estofados', 'industria de cabeceiras estofadas', 'industria de chaises', 'indústria de chaises', 'industria de retratil', 'industria de sofa retratil', 'indústria de sofá retrátil', 'industria de recliner', 'industria de poltrona reclinavel', 'industria de estofados hoteleiros', 'industria de estofados corporativos', 'fabrica de estofados planejados', 'industria de capas para estofados', 'industria de mocho', 'industria de puffs'],
    'indústrias de tubos e conexões': ['industria de tubos e conexoes', 'indústria de tubos e conexões', 'fabrica de tubos', 'fábrica de tubos', 'fabrica de conexoes', 'fábrica de conexões', 'tubos e conexoes', 'tubos e conexões', 'fabricante de tubos', 'fabricante de conexoes', 'industria de tubos pvc', 'indústria de tubos pvc', 'industria de tubos de aco', 'indústria de tubos de aço', 'industria de tubos de cobre', 'industria de tubos hidraulicos', 'indústria de tubos hidráulicos', 'industria de tubos para gas', 'indústria de tubos para gás', 'industria de tubos para esgoto', 'industria de tubos de pead', 'fabrica de conexoes hidraulicas', 'industria de conexoes em ferro fundido', 'industria de tubos para irrigacao', 'indústria de tubos para irrigação', 'industria de tubos eletricos', 'indústria de tubos elétricos', 'industria de tubos sem costura', 'industria de tubos com costura', 'industria de tubos quadrados', 'industria de tubos retangulares', 'industria de tubos galvanizados', 'industria de tubos de polietileno', 'industria de tubos de polipropileno', 'industria de tubos schedule', 'industria de conexoes industriais', 'industria de tubos para construcao civil', 'industria de mangotes', 'fabrica de joelhos e tes', 'industria de tubos para mineracao'],
    'indústrias de pvc': ['industria de pvc', 'indústria de pvc', 'fabrica de pvc', 'fábrica de pvc', 'fabricante de pvc', 'tubos de pvc', 'industria de tubos de pvc', 'fabrica de tubos de pvc', 'conexoes de pvc', 'conexões de pvc', 'industria de conexoes pvc', 'industria de perfis de pvc', 'perfis de pvc', 'industria de esquadrias de pvc', 'esquadrias de pvc', 'industria de janelas de pvc', 'industria de portas de pvc', 'industria de forros de pvc', 'forros de pvc', 'industria de mangueiras pvc', 'industria de filmes pvc', 'filme de pvc', 'industria de laminados pvc', 'industria de tubos e conexoes', 'industria de plasticos pvc', 'indústria de plásticos pvc', 'transformadora de pvc', 'transformacao de pvc', 'transformação de pvc', 'extrusao de pvc', 'extrusão de pvc', 'injecao de pvc', 'injeção de pvc', 'industria de pvc rigido', 'industria de pvc flexivel', 'calhas de pvc', 'industria de calhas pvc'],
    'indústrias de fibra de vidro': ['industria de fibra de vidro', 'indústria de fibra de vidro', 'fabrica de fibra de vidro', 'fábrica de fibra de vidro', 'fabricante de fibra de vidro', 'industria de produtos de fibra', 'industria de pecas em fibra de vidro', 'peças em fibra de vidro', 'industria de caixa dagua de fibra', 'caixa dagua de fibra', 'industria de piscinas de fibra', 'piscinas de fibra', 'industria de banheiras de fibra', 'banheiras de fibra', 'industria de cubas de fibra', 'cubas de fibra', 'industria de tanques de fibra', 'tanques de fibra', 'industria de carenagens em fibra', 'carenagens de fibra', 'industria de barcos de fibra', 'barcos de fibra', 'industria de capotas de fibra', 'capotas de fibra', 'industria de paineis de fibra de vidro', 'paineis de fibra de vidro', 'industria de telhas de fibra de vidro', 'telhas de fibra de vidro', 'industria de domos', 'domos de fibra', 'industria de coifas de fibra', 'industria de bobinados em fibra', 'bobinados em fibra', 'industria de laminados em fibra', 'laminados em fibra', 'industria de pultrudados', 'pultrudados', 'industria de mantas de fibra', 'mantas de fibra de vidro', 'industria de tecidos de fibra de vidro', 'industria de resinas para fibra', 'industria de moldes em fibra', 'industria de moldagem em fibra'],
    'indústrias de sacolas plásticas': ['industria de sacolas plasticas', 'indústria de sacolas plásticas', 'fabrica de sacolas plasticas', 'fábrica de sacolas plásticas', 'sacolas plasticas', 'sacolas plásticas', 'fabricante de sacolas', 'industria de sacolas', 'indústria de sacolas', 'industria de sacos plasticos', 'indústria de sacos plásticos', 'fabrica de sacos plasticos', 'industria de sacolas para mercado', 'industria de sacolas para supermercado', 'industria de sacolas para padaria', 'industria de sacolas para farmacia', 'industria de sacolas oxibiodegradaveis', 'industria de sacolas biodegradaveis', 'industria de sacolas reciclaveis', 'industria de sacos de lixo', 'industria de sacolas reutilizaveis', 'indústria de sacolas reutilizáveis', 'industria de sacolas personalizadas', 'industria de sacolas com alca camiseta', 'industria de sacolas alca vazada', 'industria de sacolas com solda lateral', 'industria de sacolas com fundo retangular', 'industria de sacos para congelados', 'industria de embalagens flexiveis sacola', 'industria de filme plastico sacolas', 'industria de polietileno sacolas', 'industria de sacolas de polipropileno', 'industria de sacolas de pead', 'industria de sacolas de pebd', 'industria de sacolas tnt', 'industria de ecobag', 'indústria de ecobag', 'fabricante de sacolas customizadas', 'industria de sacolas para delivery'],
    'indústrias de descartáveis plásticos': ['industria de descartaveis', 'indústria de descartáveis', 'industria de descartaveis plasticos', 'indústria de descartáveis plásticos', 'fabrica de descartaveis', 'fábrica de descartáveis', 'fabricante de descartaveis', 'copos descartaveis', 'copos plasticos', 'industria de copos descartaveis', 'industria de copos plasticos', 'industria de pratos descartaveis', 'pratos descartaveis', 'industria de talheres descartaveis', 'talheres descartaveis', 'industria de canudos', 'industria de canudos plasticos', 'industria de potes descartaveis', 'potes descartaveis', 'industria de marmitex', 'marmitex descartavel', 'industria de embalagens descartaveis', 'indústria de embalagens descartáveis', 'industria de embalagens para alimentos', 'industria de bandejas descartaveis', 'bandejas descartaveis', 'industria de tampas plasticas', 'industria de copos para festa', 'industria de embalagens para sorvete', 'industria de embalagens para fast food', 'industria de embalagens biodegradaveis', 'industria de descartaveis biodegradaveis', 'industria de embalagens compostaveis', 'industria de descartaveis ecologicos', 'industria de copos para chopp', 'industria de garrafinhas plasticas', 'industria de pe descartaveis', 'distribuidora de descartaveis', 'industria de utilidades plasticas'],
    'indústrias de brinquedos': ['industria de brinquedos', 'indústria de brinquedos', 'fabrica de brinquedos', 'fábrica de brinquedos', 'brinquedos', 'fabricante de brinquedos', 'industria de brinquedos plasticos', 'indústria de brinquedos plásticos', 'industria de brinquedos educativos', 'industria de bonecas', 'indústria de bonecas', 'industria de carrinhos de brinquedo', 'industria de pelucias', 'indústria de pelúcias', 'fabrica de pelucias', 'industria de jogos', 'indústria de jogos', 'industria de quebra-cabeca', 'indústria de quebra-cabeça', 'industria de brinquedos de madeira', 'industria de brinquedos pedagogicos', 'industria de brinquedos infantis', 'industria de brinquedos eletronicos', 'indústria de brinquedos eletrônicos', 'industria de brinquedos para bebe', 'industria de bichinhos de pelucia', 'industria de blocos de montar', 'industria de carrinhos eletricos', 'indústria de carrinhos elétricos', 'industria de bicicletas infantis', 'industria de patinetes', 'industria de triciclos', 'industria de balanços', 'industria de gangorras', 'industria de brinquedos de praca', 'indústria de brinquedos de praça', 'industria de brinquedos infantis em pvc', 'fabrica de bonecos colecionaveis'],
    'indústrias de joias': ['industria de joias', 'indústria de joias', 'fabrica de joias', 'fábrica de joias', 'fabricante de joias', 'industria de bijuterias', 'indústria de bijuterias', 'fabrica de bijuterias', 'fabricante de bijuteria', 'industria de semijoias', 'indústria de semijoias', 'fabrica de semijoias', 'fabricante de semijoias', 'industria de folheados', 'fabrica de folheados', 'industria de aliancas', 'indústria de alianças', 'fabrica de aliancas', 'industria de aneis', 'fabrica de aneis', 'industria de correntes', 'fabrica de correntes', 'industria ourivesaria', 'ourives industrial', 'industria de prata', 'industria de ouro', 'industria de joias finas', 'industria de relogios', 'indústria de relógios', 'fabrica de relogios', 'industria de pulseiras', 'fabrica de pulseiras', 'industria de brincos', 'fabrica de brincos', 'industria de pingentes', 'industria de joias folheadas', 'fundicao de joias', 'fundição de joias'],
    'indústrias de etiquetas e rótulos': ['industria de etiquetas', 'indústria de etiquetas', 'industria de rotulos', 'indústria de rótulos', 'fabrica de etiquetas', 'fábrica de etiquetas', 'fabrica de rotulos', 'fábrica de rótulos', 'fabricante de etiquetas', 'fabricante de rotulos', 'etiquetas adesivas', 'rotulos adesivos', 'rótulos adesivos', 'impressao de etiquetas', 'impressão de etiquetas', 'impressao de rotulos', 'industria graficas de etiquetas', 'industria de etiquetas autoadesivas', 'industria de etiquetas em bobina', 'etiquetas em bobina', 'industria de etiquetas termicas', 'etiquetas termicas', 'industria de etiquetas industriais', 'etiquetas industriais', 'industria de etiquetas para roupas', 'industria de tags', 'industria de tags adesivos', 'industria de selos', 'industria de selos adesivos', 'industria de rotulos para garrafas', 'industria de rotulos para alimentos', 'industria de rotulos termoencolhiveis', 'rotulo shrink', 'sleeve label', 'industria de sleeve', 'industria de etiquetas em poliester', 'industria de etiquetas em vinil', 'industria de etiquetas wash care', 'industria de etiquetas para industria farmaceutica', 'industria de etiquetas hot stamping', 'flexografia de etiquetas', 'industria de impressao digital de etiquetas'],
    'indústrias de caixas de papelão': ['industria de caixas de papelao', 'indústria de caixas de papelão', 'fabrica de caixas de papelao', 'fábrica de caixas de papelão', 'caixas de papelao', 'caixas de papelão', 'fabrica de papelao', 'fábrica de papelão', 'industria de papelao', 'indústria de papelão', 'fabricante de caixas', 'industria de embalagens de papelao', 'indústria de embalagens de papelão', 'fabricante de papelao ondulado', 'industria de papelao ondulado', 'indústria de papelão ondulado', 'industria de chapas de papelao', 'industria de caixas de transporte', 'industria de caixas para mudanca', 'industria de caixas para ecommerce', 'industria de caixas personalizadas', 'industria de embalagens corrugadas', 'industria de papelao corrugado', 'indústria de papelão corrugado', 'industria de caixas para frutas', 'industria de caixa exportacao', 'industria de caixas grandes', 'fabrica de embalagens de papel', 'industria de display de papelao', 'industria de berco de papelao', 'industria de divisorias de papelao', 'industria de bandeja de papelao', 'industria de caixas pesadas', 'industria de caixas leves', 'industria de papel kraft'],
    'indústrias de paletes': ['industria de paletes', 'indústria de paletes', 'fabrica de paletes', 'fábrica de paletes', 'fabricante de paletes', 'palete de madeira', 'paletes de madeira', 'palete pbr', 'paletes pbr', 'industria de pallets', 'indústria de pallets', 'fabrica de pallets', 'fábrica de pallets', 'pallet de madeira', 'pallets de madeira', 'industria de embalagens de madeira', 'indústria de embalagens de madeira', 'engradados de madeira', 'industria de engradados', 'caixas de madeira', 'industria de caixas de madeira', 'industria de paletes plasticos', 'paletes plasticos', 'paletes plásticos', 'industria de paletes de plastico', 'industria de chapas para palete', 'recuperacao de paletes', 'recuperação de paletes', 'reforma de paletes', 'reciclagem de paletes', 'industria madeireira de paletes', 'serraria de paletes', 'palete descartavel', 'paletes descartaveis', 'palete fumigado', 'palete tratado', 'industria de pallets pbr', 'fabrica de paletes industriais'],
    'indústrias de compensados': ['industria de compensados', 'indústria de compensados', 'fabrica de compensados', 'fábrica de compensados', 'fabricante de compensados', 'compensado naval', 'compensado plastificado', 'compensado resinado', 'compensado multilaminado', 'compensado de pinus', 'compensado de eucalipto', 'compensado de cedrinho', 'compensado para forma', 'compensado para construcao', 'compensado para construção', 'compensado para movel', 'compensado para móvel', 'industria de chapas compensadas', 'indústria de chapas compensadas', 'industria de laminados de madeira', 'indústria de laminados de madeira', 'industria laminadora', 'laminadora de madeira', 'industria de capas de compensado', 'industria de compensado fenolico', 'compensado fenolico', 'compensado virola', 'compensado pinus', 'compensado de baixa densidade', 'compensado de alta densidade', 'industria de chapas finas de madeira', 'industria de painel compensado', 'industria de tabuas', 'industria de madeira beneficiada', 'distribuidora de compensados', 'industria de chapas de pinus', 'industria de chapas de eucalipto', 'industria de plywood', 'plywood', 'industria de chapas marítimas'],
    'indústrias de mdf e mdp': ['industria de mdf', 'indústria de mdf', 'industria de mdp', 'indústria de mdp', 'fabrica de mdf', 'fábrica de mdf', 'fabrica de mdp', 'fábrica de mdp', 'fabricante de mdf', 'fabricante de mdp', 'chapa de mdf', 'chapas de mdf', 'chapa de mdp', 'chapas de mdp', 'industria de chapas de madeira', 'indústria de chapas de madeira', 'industria de paineis de madeira', 'indústria de painéis de madeira', 'painel de mdf', 'painel de mdp', 'painel de madeira', 'industria de aglomerado', 'indústria de aglomerado', 'chapa aglomerada', 'industria de osb', 'painel osb', 'industria de hdf', 'hdf', 'industria de mdf cru', 'industria de mdf revestido', 'industria de mdf melaminico', 'mdf melaminico', 'industria de mdf bp', 'mdf bp', 'industria de mdp melaminico', 'industria de paineis revestidos', 'industria moveleira de chapas', 'industria de fibras de madeira', 'industria de paineis de fibra', 'industria de chapas para movelaria', 'distribuidora de mdf', 'distribuidora de mdp'],
    'indústrias de portas e janelas': ['industria de portas e janelas', 'indústria de portas e janelas', 'fabrica de portas', 'fábrica de portas', 'fabrica de janelas', 'fábrica de janelas', 'industria de portas', 'indústria de portas', 'industria de janelas', 'indústria de janelas', 'fabricante de portas', 'fabricante de janelas', 'industria de esquadrias', 'indústria de esquadrias', 'esquadrias de aluminio', 'esquadrias de alumínio', 'esquadrias de madeira', 'esquadrias de pvc', 'esquadrias de aco', 'esquadrias de aço', 'industria de portas de madeira', 'indústria de portas de madeira', 'industria de portas de aluminio', 'industria de portas de aço', 'industria de janelas de aluminio', 'industria de janelas de madeira', 'industria de janelas de pvc', 'industria de portas blindadas', 'indústria de portas blindadas', 'industria de portas corta fogo', 'industria de portas anti-ruido', 'industria de portas pivotantes', 'industria de porta camarao', 'indústria de porta camarão', 'industria de portas de correr', 'industria de janelas maxim ar', 'industria de portas residenciais', 'industria de portas comerciais', 'industria de janelas guilhotina', 'industria de janelas basculantes', 'industria de portas seccionadas', 'industria de portas industriais', 'industria de portoes industriais'],
    'indústrias de telhas': ['industria de telhas', 'indústria de telhas', 'fabrica de telhas', 'fábrica de telhas', 'fabricante de telhas', 'telha ceramica', 'telha cerâmica', 'telha de barro', 'telha colonial', 'telha portuguesa', 'telha romana', 'telha americana', 'telha esmaltada', 'telha de fibrocimento', 'telha metalica', 'telha metálica', 'telha sanduiche', 'telha sanduíche', 'telha termoacustica', 'telha termoacústica', 'telha galvanizada', 'telha de aluminio', 'telha de alumínio', 'telha de aço', 'telha de zinco', 'telha de pvc', 'telha translucida', 'telha translúcida', 'telha solar', 'telha de concreto', 'industria de telhas ceramicas', 'indústria de telhas cerâmicas', 'fabrica de telhas ceramicas', 'olaria', 'olarias', 'industria ceramica vermelha', 'indústria cerâmica vermelha', 'ceramica de telhas', 'cerâmica de telhas', 'fabrica de cobertura', 'industria de coberturas metalicas'],
    'indústrias de blocos e tijolos': ['industria de blocos', 'indústria de blocos', 'industria de tijolos', 'indústria de tijolos', 'fabrica de blocos', 'fábrica de blocos', 'fabrica de tijolos', 'fábrica de tijolos', 'fabricante de blocos', 'fabricante de tijolos', 'olaria', 'olarias', 'ceramica vermelha', 'cerâmica vermelha', 'industria ceramica', 'indústria cerâmica', 'tijolo ceramico', 'tijolo cerâmico', 'tijolo baiano', 'tijolo macico', 'tijolo maciço', 'tijolo de barro', 'tijolo de oito furos', 'tijolo aparente', 'tijolo refratario', 'tijolo refratário', 'bloco ceramico', 'bloco cerâmico', 'bloco estrutural', 'bloco de concreto', 'bloco de vedacao', 'bloco de vedação', 'industria de blocos de concreto', 'fabrica de blocos de concreto', 'industria de tijolo aparente', 'industria de tijolo ecologico', 'tijolo ecologico', 'tijolo de solo cimento', 'industria de pre moldados de concreto', 'industria de canaletas de concreto', 'industria de meio fio', 'industria de pavers', 'pavers', 'industria de pisos intertravados'],
    'indústrias de argamassa': ['industria de argamassa', 'indústria de argamassa', 'industrias de argamassa', 'indústrias de argamassa', 'fabrica de argamassa', 'fábrica de argamassa', 'fabricante de argamassa', 'producao de argamassa', 'produção de argamassa', 'argamassa industrializada', 'argamassa colante', 'argamassa de assentamento', 'argamassa de rejunte', 'argamassa polimerica', 'argamassa polimérica', 'argamassa autonivelante', 'argamassa estabilizada', 'industria de rejunte', 'indústria de rejunte', 'fabrica de rejunte', 'fábrica de rejunte', 'industria de cimento colante', 'fabrica de cimento colante', 'fábrica de cimento colante', 'argamassa pronta', 'fabricante de argamassa pronta', 'industria de massa para construcao', 'indústria de massa para construção', 'argamassa industrial', 'industria de chapisco', 'industria de reboco pronto', 'fabricante de chapisco', 'industria de massa unica', 'indústria de massa única', 'producao de argamassa colante'],
    'indústrias de impermeabilizantes': ['industria de impermeabilizantes', 'indústria de impermeabilizantes', 'fabrica de impermeabilizantes', 'fábrica de impermeabilizantes', 'fabricante de impermeabilizantes', 'producao de impermeabilizantes', 'produção de impermeabilizantes', 'impermeabilizante asfaltico', 'impermeabilizante asfáltico', 'manta asfaltica', 'manta asfáltica', 'fabrica de manta asfaltica', 'fábrica de manta asfáltica', 'industria de manta asfaltica', 'indústria de manta asfáltica', 'industria de membrana liquida', 'indústria de membrana líquida', 'membrana acrilica', 'membrana acrílica', 'industria de membrana acrilica', 'fabrica de pintura impermeavel', 'fábrica de pintura impermeável', 'tinta impermeabilizante industria', 'industria de impermeabilizante para piscina', 'industria de impermeabilizante para laje', 'fabricante de impermeabilizante poliuretano', 'industria de poliuretano impermeabilizante', 'producao de impermeabilizante cimenticio', 'industria de manta liquida', 'fabrica de revestimento impermeabilizante', 'industria de aditivos impermeabilizantes', 'industria de selante impermeabilizante', 'industria de hidrofugante', 'fabricante de manta pvc'],
    'indústrias de baterias': ['industria de baterias', 'indústria de baterias', 'fabrica de baterias', 'fábrica de baterias', 'baterias automotivas', 'bateria automotiva', 'industria de bateria estacionaria', 'indústria de bateria estacionária', 'bateria estacionaria', 'bateria estacionária', 'industria de bateria de litio', 'indústria de bateria de lítio', 'bateria de litio', 'bateria de lítio', 'industria de pilhas', 'indústria de pilhas', 'fabricante de baterias', 'industria de bateria tracionaria', 'industria de bateria solar', 'bateria solar', 'bateria nobreak', 'bateria de nobreak', 'industria de bateria de chumbo acido', 'indústria de bateria de chumbo ácido', 'industria de baterias industriais', 'industria de bateria recarregavel', 'indústria de bateria recarregável', 'industria de bateria moto', 'industria de bateria caminhao', 'indústria de bateria caminhão', 'reciclagem de baterias industria', 'industria de bateria nautica', 'indústria de bateria náutica', 'bateria para empilhadeira', 'industria de bateria empilhadeira', 'industria de pilha alcalina', 'fabrica de pilhas', 'linha de baterias'],
    'indústrias de transformadores': ['industria de transformadores', 'indústria de transformadores', 'fabrica de transformadores', 'fábrica de transformadores', 'fabricante de transformadores', 'producao de transformadores', 'produção de transformadores', 'transformador eletrico industria', 'transformador elétrico indústria', 'transformador de potencia', 'transformador de potência', 'transformador a seco', 'transformador a oleo', 'transformador a óleo', 'transformador de distribuicao', 'transformador de distribuição', 'transformador trifasico', 'transformador trifásico', 'transformador monofasico', 'transformador monofásico', 'industria de transformador eletrico', 'fabricante de transformador trifasico', 'industria eletroeletronica transformador', 'industria de subestacao', 'indústria de subestação', 'fabrica de subestacao', 'fábrica de subestação', 'industria de reatores', 'indústria de reatores', 'fabricante de autotransformador', 'industria de transformador isolador', 'industria de transformador a seco', 'industria de equipamentos eletricos', 'transformador industrial fabricante', 'industria de bobinas eletricas'],
    'indústrias de motores elétricos': ['industria de motores eletricos', 'indústria de motores elétricos', 'fabrica de motores eletricos', 'fábrica de motores elétricos', 'fabricante de motores eletricos', 'motor eletrico industrial', 'motores eletricos industriais', 'industria de motores trifasicos', 'industria de motores monofasicos', 'motor trifasico', 'motor monofasico', 'industria de motores wegline', 'industria de motores de inducao', 'indústria de motores de indução', 'motor de inducao', 'industria de servomotores', 'servomotor', 'industria de motoredutores', 'motoredutor', 'industria de bombas com motor', 'industria de motores para portao', 'motor para portao', 'industria de motores eletricos para industria', 'industria de motores eletricos automotivos', 'industria de motores de alta tensao', 'industria de motores de baixa tensao', 'industria de motores ip55', 'industria de motores explosao', 'rebobinagem de motores', 'retifica de motores eletricos', 'industria de motores nema', 'industria de motores iec', 'industria de motores assincronos', 'industria de motores sincronos', 'fabrica de motores industriais'],
    'indústrias de geradores': ['industria de geradores', 'indústria de geradores', 'fabrica de geradores', 'fábrica de geradores', 'fabricante de geradores', 'gerador de energia', 'geradores de energia', 'grupo gerador', 'grupos geradores', 'industria de grupos geradores', 'industria de geradores diesel', 'geradores diesel', 'industria de geradores a gasolina', 'industria de geradores estacionarios', 'industria de geradores moveis', 'industria de geradores portateis', 'geradores portateis', 'industria de alternadores', 'alternadores industriais', 'industria de geradores eolicos', 'indústria de geradores eólicos', 'industria de geradores solares', 'industria de geradores de emergencia', 'geradores de emergencia', 'industria de no break', 'no break industrial', 'industria de ups', 'industria de geradores silenciados', 'geradores silenciados', 'industria de geradores industriais', 'industria de geradores comerciais', 'industria de geradores residenciais', 'industria de geradores caterpillar', 'industria de geradores cummins', 'manutencao de geradores', 'locacao de geradores', 'locação de geradores'],
    'indústrias de painéis solares': ['industria de paineis solares', 'indústria de painéis solares', 'fabrica de paineis solares', 'fábrica de painéis solares', 'fabricante de paineis solares', 'fabricante de painéis solares', 'producao de paineis solares', 'produção de painéis solares', 'industria fotovoltaica', 'indústria fotovoltaica', 'fabrica de modulos fotovoltaicos', 'fábrica de módulos fotovoltaicos', 'fabricante de modulos solares', 'modulo fotovoltaico fabricante', 'industria de celulas fotovoltaicas', 'indústria de células fotovoltaicas', 'industria de placas solares', 'indústria de placas solares', 'fabrica de placas solares', 'fábrica de placas solares', 'industria de inversor solar', 'indústria de inversor solar', 'fabricante de inversor fotovoltaico', 'industria de estrutura para painel solar', 'industria de equipamentos solares', 'indústria de equipamentos solares', 'industria de energia solar', 'indústria de energia solar', 'producao modulos solares', 'industria solar fotovoltaica', 'industria de paineis solares termicos', 'industria de coletor solar', 'fabrica de coletor solar', 'fábrica de coletor solar', 'fabricante coletor termico', 'industria componentes solares'],
    'indústrias de implementos agrícolas': ['industria de implementos', 'indústria de implementos', 'fabrica de implementos agricolas', 'fábrica de implementos agrícolas', 'industria de implementos agricolas', 'indústria de implementos agrícolas', 'fabricante de implementos agricolas', 'fabricante de implementos agrícolas', 'producao de implementos agricolas', 'produção de implementos agrícolas', 'industria de plantadeiras', 'indústria de plantadeiras', 'fabrica de plantadeiras', 'fábrica de plantadeiras', 'industria de pulverizadores', 'indústria de pulverizadores', 'fabrica de pulverizadores agricolas', 'industria de colheitadeiras', 'indústria de colheitadeiras', 'industria de semeadoras', 'indústria de semeadoras', 'industria de arados', 'indústria de arados', 'fabrica de grades agricolas', 'fábrica de grades agrícolas', 'industria de roçadeiras agricolas', 'industria de carretas agricolas', 'industria de reboques agricolas', 'fabricante de enfardadora', 'industria de ensiladeira', 'industria de plataforma de colheita', 'industria de subsolador', 'industria de distribuidor de calcario', 'industria maquinas agricolas', 'indústria máquinas agrícolas', 'fabrica de equipamentos agricolas', 'fábrica de equipamentos agrícolas'],
    'indústrias de equipamentos hospitalares': ['industria de equipamentos hospitalares', 'indústria de equipamentos hospitalares', 'fabrica de equipamentos medicos', 'fábrica de equipamentos médicos', 'fabricante de equipamentos hospitalares', 'fabricante de equipamentos medicos', 'fabricante de equipamentos médicos', 'industria de produtos hospitalares', 'indústria de produtos hospitalares', 'fabrica de macas hospitalares', 'fábrica de macas hospitalares', 'fabrica de camas hospitalares', 'fábrica de camas hospitalares', 'fabrica de mobiliario hospitalar', 'fábrica de mobiliário hospitalar', 'fabrica de autoclaves', 'fabrica de monitores cardiacos', 'fábrica de monitores cardíacos', 'fabrica de respiradores', 'fabrica de ventiladores pulmonares', 'fabrica de cadeiras de rodas', 'fabrica de instrumental cirurgico', 'fábrica de instrumental cirúrgico', 'fabrica de aparelhos hospitalares', 'industria de equipamentos para uti', 'indústria de equipamentos para uti', 'industria de bombas de infusao', 'indústria de bombas de infusão', 'industria de equipamentos odontologicos', 'industria de equipamentos para fisioterapia', 'industria de equipamentos para diagnostico', 'industria de equipamentos para radiologia', 'fabrica de aparelhos de raio x', 'industria de equipamentos para hemodialise', 'fabricante de equipamentos para esterilizacao', 'industria de equipamentos para laboratorio clinico', 'industria de equipamentos para centro cirurgico', 'industria de produtos medico-hospitalares', 'industria de produtos médico-hospitalares', 'fabricante de aparelhos médicos', 'industria medico hospitalar'],
    'indústrias de alumínio': ['industria de aluminio', 'indústria de alumínio', 'fabrica de aluminio', 'fábrica de alumínio', 'aluminio', 'alumínio', 'laminado de aluminio', 'laminado de alumínio', 'perfil de aluminio', 'perfil de alumínio', 'extrusao de aluminio', 'extrusão de alumínio', 'industria de extrusao de aluminio', 'indústria de extrusão de alumínio', 'fundicao de aluminio', 'fundição de alumínio', 'tarugo de aluminio', 'tarugo de alumínio', 'chapa de aluminio', 'chapa de alumínio', 'bobina de aluminio', 'bobina de alumínio', 'industria de esquadrias de aluminio', 'industria de embalagens de aluminio', 'industria de papel aluminio', 'fabricante de aluminio', 'fabricante de alumínio', 'aluminio industrial', 'alumínio industrial', 'industria metalurgica aluminio', 'indústria metalúrgica alumínio', 'industria de panelas de aluminio', 'industria de utensilios de aluminio', 'reciclagem de aluminio industria', 'industria de aluminio anodizado', 'industria de aluminio pintado', 'industria de tubo de aluminio', 'industria de barra de aluminio', 'industria de fio de aluminio', 'aluminio para construcao'],
    'indústrias de carrocerias': ['industria de carrocerias', 'indústria de carrocerias', 'fabrica de carrocerias', 'fábrica de carrocerias', 'fabricante de carrocerias', 'carroceria de caminhao', 'carrocerias de caminhao', 'carroceria de madeira', 'carroceria metalica', 'carroceria metálica', 'carroceria sider', 'carroceria bau', 'carroceria baú', 'industria de bau de aluminio', 'industria de bau frigorifico', 'baú frigorifico', 'industria de carrocerias frigorificas', 'carrocerias frigorificas', 'industria de carrocerias graneleiras', 'carroceria graneleira', 'industria de carrocerias basculantes', 'carroceria basculante', 'industria de implementos rodoviarios', 'implementos rodoviarios', 'industria de semi reboques', 'semi reboque', 'industria de reboques', 'reboques', 'industria de cacambas', 'indústria de caçambas', 'cacamba basculante', 'industria de pranchas rodoviarias', 'industria de tanques rodoviarios', 'industria de carrocerias para utilitarios', 'industria de carrocerias de onibus', 'indústria de carrocerias de ônibus', 'encarrocadora', 'encarrocadoras', 'industria de cabines', 'industria de furgoes', 'furgoes', 'furgões'],
    'indústrias de casas pré-fabricadas': ['fabrica de casas pre-fabricadas', 'fábrica de casas pré-fabricadas', 'industria de casas', 'indústria de casas', 'casa pre-fabricada', 'casa pré-fabricada', 'casas pre-fabricadas', 'casas pré-fabricadas', 'pre-fabricacao habitacional', 'pré-fabricação habitacional', 'fabricante de casas', 'industrializacao de casas', 'industrialização de casas', 'steel frame casas', 'wood frame casas', 'casa modular fabrica', 'casa modular fábrica', 'casa container industria', 'fabrica de modulos habitacionais', 'industria habitacional', 'indústria habitacional', 'casa de madeira pre-fabricada', 'casa de madeira pré-fabricada', 'casa popular pre-fabricada', 'kit casa', 'kit pre-fabricado', 'kit pré-fabricado', 'industrializacao construtiva', 'industrialização construtiva', 'planta de casas', 'industria de habitacoes', 'indústria de habitações'],
    'indústrias farmoquímicas': ['industria farmoquimica', 'indústria farmoquímica', 'farmoquimica', 'farmoquímica', 'insumo farmaceutico', 'insumo farmacêutico', 'insumos farmaceuticos', 'insumos farmacêuticos', 'principio ativo farmaceutico', 'princípio ativo farmacêutico', 'ifa', 'industria farmoquimica brasileira', 'fabricante de insumos farmaceuticos', 'fabricante de farmoquimicos', 'industria de farmoquimicos', 'sintese de farmoquimicos', 'síntese de farmoquímicos', 'fabricacao de medicamentos farmoquimica', 'industria quimica farmaceutica', 'indústria química farmacêutica', 'matéria prima farmacêutica', 'materia prima farmaceutica', 'industria de excipientes', 'fabrica de excipientes', 'industria de api', 'fabricante de api', 'farmoquimica nacional', 'farmoquímica nacional', 'farmoquimica veterinaria', 'farmoquímica veterinária', 'industria de quimicos para saude', 'farmoquimica industrial'],
    'agroindústrias de embutidos': ['agroindustria de embutidos', 'agroindústria de embutidos', 'industria de embutidos', 'indústria de embutidos', 'fabrica de embutidos', 'fábrica de embutidos', 'embutidos', 'fabricante de embutidos', 'industria de linguica', 'indústria de linguiça', 'fabrica de linguica', 'fábrica de linguiça', 'industria de salame', 'fabrica de salame', 'fábrica de salame', 'industria de salsicha', 'fabrica de salsicha', 'industria de presunto', 'fabrica de presunto', 'fábrica de presunto', 'industria de mortadela', 'fabrica de mortadela', 'industria de bacon', 'fabrica de bacon', 'agroindustria de carnes', 'agroindústria de carnes', 'frigorifico de embutidos', 'frigorífico de embutidos', 'embutidos artesanais', 'embutidos coloniais', 'embutidos defumados', 'industria de defumados', 'fabrica de copa', 'fábrica de copa', 'industria de calabresa'],
    'lojas de tapetes orientais': ['tapetes orientais', 'tapete oriental', 'loja de tapetes orientais', 'tapetes persas', 'tapete persa', 'tapetes turcos', 'tapete turco', 'tapeçaria oriental', 'tapecaria oriental', 'casa de tapetes orientais', 'tapetes importados', 'tapetes artesanais orientais', 'tapetes feitos a mao', 'tapetes feitos à mão', 'tapetes de seda', 'tapetes de la', 'tapetes de lã', 'galeria de tapetes orientais', 'comercio de tapetes orientais', 'comércio de tapetes orientais', 'tapetes kilim', 'tapetes shiraz', 'tapetes tabriz', 'tapetes esfahan', 'tapetes nain', 'restauracao de tapetes orientais', 'restauração de tapetes orientais', 'lavagem de tapetes orientais', 'avaliacao de tapetes orientais', 'avaliação de tapetes orientais', 'tapetes decorativos orientais', 'showroom de tapetes orientais'],
    'indústrias galvânicas': ['industria galvanica', 'indústria galvânica', 'industrias galvanicas', 'indústrias galvânicas', 'galvanica', 'galvânica', 'galvanizacao', 'galvanização', 'galvanoplastia', 'industria de galvanoplastia', 'indústria de galvanoplastia', 'tratamento galvanico', 'tratamento galvânico', 'niquelagem', 'cromagem', 'zincagem', 'cobreagem', 'estanhagem', 'douracao', 'prateacao', 'anodizacao', 'anodização', 'tratamento de superficies', 'tratamento de superfícies', 'revestimento metalico', 'revestimento metálico', 'servicos galvanicos', 'serviços galvânicos', 'industria de tratamento de superficie', 'industria de zincagem', 'industria de cromagem', 'cromagem dura', 'cromacao decorativa', 'industria de niquel quimico', 'passivacao', 'passivação', 'fosfatizacao', 'fosfatização', 'pintura eletrostatica', 'revestimento eletrolitico', 'revestimento eletrolítico'],
    'indústrias madeireiras': ['industria madeireira', 'indústria madeireira', 'industrias madeireiras', 'indústrias madeireiras', 'serraria', 'serrarias', 'madeireira industria', 'madeireira indústria', 'beneficiamento de madeira', 'beneficiamento de madeiras', 'desdobramento de madeira', 'industria de madeira', 'indústria de madeira', 'industria de madeiras serradas', 'fabricacao de madeira serrada', 'fabricação de madeira serrada', 'industria de compensados', 'indústria de compensados', 'fabrica de compensados', 'fábrica de compensados', 'fabrica de mdf', 'fábrica de mdf', 'industria de mdf', 'indústria de mdf', 'fabrica de mdp', 'fabrica de osb', 'industria de painel de madeira', 'indústria de painel de madeira', 'fabrica de paineis de madeira', 'industria de laminados de madeira', 'industria de chapas de madeira', 'fabrica de portas de madeira', 'industria de pisos de madeira', 'industria de molduras de madeira', 'industria de palitos de madeira', 'industria de embalagens de madeira', 'industria de pallets de madeira', 'fabrica de pallets madeira', 'fabricacao de paineis compensados', 'industria de madeira beneficiada', 'industria moveleira em madeira'],
    'indústrias moveleiras': ['industria moveleira', 'indústria moveleira', 'industrias moveleiras', 'indústrias moveleiras', 'fabrica de moveis', 'fábrica de móveis', 'fabricante de moveis', 'fabricante de móveis', 'movelaria', 'movelarias', 'fabricacao de moveis', 'fabricação de móveis', 'industria de moveis', 'indústria de móveis', 'industria de moveis residenciais', 'industria de moveis corporativos', 'indústria de móveis corporativos', 'industria de moveis para escritorio', 'indústria de móveis para escritório', 'industria de moveis para cozinha', 'indústria de móveis para cozinha', 'industria de moveis planejados', 'indústria de móveis planejados', 'industria de moveis sob medida', 'industria de moveis modulados', 'fabrica de armarios', 'fábrica de armários', 'fabrica de cadeiras', 'fábrica de cadeiras', 'fabrica de mesas', 'fábrica de mesas', 'fabrica de sofas', 'fábrica de sofás', 'fabrica de estantes', 'fabrica de roupeiros', 'fabrica de moveis em mdf', 'fabrica de moveis em madeira macica', 'fábrica de móveis em madeira maciça', 'fabrica de moveis estofados', 'fabrica de moveis tubulares', 'industria de moveis hospitalares', 'industria de moveis para hotelaria', 'fabricante de moveis para hotelaria', 'unidade fabril moveleira', 'fabricacao em serie de moveis'],
    'indústrias naval': ['industria naval', 'indústria naval', 'industrias navais', 'indústrias navais', 'estaleiro', 'estaleiros', 'construcao naval', 'construção naval', 'reparo naval', 'manutencao naval', 'manutenção naval', 'industria de embarcacoes', 'indústria de embarcações', 'fabrica de embarcacoes', 'fabricante de barcos', 'fabrica de barcos', 'fábrica de barcos', 'industria de lanchas', 'fabrica de lanchas', 'industria de iates', 'fabrica de iates', 'industria de navios', 'fabrica de navios', 'industria de cascos', 'fabricante de casco', 'industria de motores marítimos', 'industria de motores nauticos', 'industria de equipamentos navais', 'industria nautica', 'indústria náutica', 'marinas industriais', 'industria de barcos de pesca', 'fabrica de jet ski', 'industria de plataformas', 'industria offshore', 'industria de docagem', 'dique seco', 'dique flutuante', 'industria de pintura naval', 'industria de solda naval', 'industria metalmecanica naval'],
    'indústrias petroquímicas': ['industria petroquimica', 'indústria petroquímica', 'industrias petroquimicas', 'indústrias petroquímicas', 'petroquimica', 'petroquímica', 'refinaria', 'refinarias', 'refino de petroleo', 'refino de petróleo', 'industria de derivados de petroleo', 'indústria de derivados de petróleo', 'fabrica de plasticos petroquimicos', 'industria de polietileno', 'industria de polipropileno', 'industria de pvc petroquimico', 'industria de polimeros', 'indústria de polímeros', 'fabrica de polimeros', 'industria de eteno', 'industria de propeno', 'industria de benzeno', 'industria de butadieno', 'industria de etileno', 'craqueamento', 'craqueamento catalitico', 'industria de resinas termoplasticas', 'fabrica de resinas', 'industria de solventes petroquimicos', 'industria de aromaticos', 'industria de olefinas', 'industria de parafinas', 'industria quimica de base', 'indústria química de base', 'industria de gas natural', 'industria de glp', 'complexo petroquimico', 'polo petroquimico', 'polo petroquímico', 'industria de derivados quimicos'],

    // ===== EMPRESAS DIVERSAS FALTANTES =====
    'empresas de climatização': ['climatizacao', 'climatização', 'empresa de climatizacao', 'empresa de climatização', 'sistema de climatizacao', 'sistema de climatização', 'projeto de climatizacao', 'projeto de climatização', 'engenharia de climatizacao', 'engenharia de climatização', 'climatizacao predial', 'climatização predial', 'climatizacao comercial', 'climatização comercial', 'climatizacao residencial', 'climatização residencial', 'climatizacao industrial', 'climatização industrial', 'climatizacao hospitalar', 'climatização hospitalar', 'instalacao de climatizacao', 'instalação de climatização', 'manutencao de climatizacao', 'manutenção de climatização', 'pmoc climatizacao', 'pmoc climatização', 'climatizacao por agua gelada', 'climatização por água gelada', 'climatizacao evaporativa', 'climatização evaporativa', 'climatizacao adiabatica', 'climatização adiabática', 'sistemas hvac', 'hvac engenharia', 'hvac comercial', 'hvac industrial', 'projetos hvac', 'manutencao hvac', 'manutenção hvac', 'climatizacao para shopping', 'climatização para shopping', 'climatizacao para hospital', 'climatização para hospital', 'climatizacao para galpao', 'climatização para galpão', 'sistemas de ar condicionado central'],
    'empresas de refrigeração industrial': ['refrigeracao industrial', 'refrigeração industrial', 'empresa de refrigeracao industrial', 'empresa de refrigeração industrial', 'sistema de refrigeracao industrial', 'camara fria', 'câmara fria', 'camaras frias', 'câmaras frias', 'tunel de congelamento', 'túnel de congelamento', 'chiller industrial', 'rack de refrigeracao', 'rack de refrigeração', 'condensadora industrial', 'evaporadora industrial', 'manutencao de camara fria', 'manutenção de câmara fria', 'instalacao de camara fria', 'instalação de câmara fria', 'projeto de refrigeracao', 'projeto de refrigeração', 'engenharia de refrigeracao', 'climatizacao industrial', 'climatização industrial', 'sistema de amonia', 'sistema de amônia', 'refrigeracao por amonia', 'refrigeração por amônia', 'refrigeracao por co2', 'refrigeracao a glicol', 'sistemas frigorificos', 'sistemas frigoríficos', 'refrigeracao para frigorifico', 'refrigeracao para industria alimenticia', 'refrigeração para indústria alimentícia', 'refrigeracao para laboratorio', 'refrigeração para laboratório', 'refrigeracao para supermercado', 'manutencao de chiller', 'manutencao de compressor industrial', 'assistencia tecnica refrigeracao industrial', 'assistência técnica refrigeração industrial', 'expansao direta refrigeracao', 'sistemas de refrigeracao comercial pesada', 'condensador evaporativo', 'frio industrial', 'refrigeracao comercial pesada', 'engenharia frigorifica', 'instalacao frigorifica', 'assistencia tecnica camara fria'],
    'empresas de ventilação industrial': ['ventilacao industrial', 'ventilação industrial', 'exaustao industrial', 'exaustão industrial', 'sistema de exaustao', 'sistema de exaustão', 'exaustores industriais', 'ventiladores industriais', 'dutos industriais', 'duto galvanizado', 'exaustor centrifugo', 'exaustor centrífugo', 'coifa industrial', 'sistema de ar industrial', 'renovacao de ar', 'renovação de ar', 'climatizacao industrial', 'climatização industrial', 'ar comprimido', 'filtragem industrial', 'captacao de poeira', 'captação de poeira', 'despoeiramento', 'manga filtrante', 'soprador industrial', 'insuflamento', 'pressurizacao industrial', 'pressurização industrial', 'exaustao para galpao', 'exaustão para galpão', 'projeto de ventilacao', 'projeto de ventilação', 'engenharia de ventilacao', 'engenharia de ventilação', 'industria de exaustao'],
    'empresas de caldeiras e vapor': ['caldeiras', 'caldeira industrial', 'caldeiras industriais', 'gerador de vapor', 'geradores de vapor', 'fabrica de caldeiras', 'fábrica de caldeiras', 'fabricante de caldeiras', 'manutencao de caldeiras', 'manutenção de caldeiras', 'inspecao de caldeiras', 'inspeção de caldeiras', 'caldeiraria caldeiras', 'caldeira a vapor', 'caldeira flamotubular', 'caldeira aquatubular', 'caldeira eletrica', 'caldeira elétrica', 'caldeira a lenha', 'caldeira a gas', 'caldeira a gás', 'caldeira a oleo', 'caldeira a óleo', 'caldeira a biomassa', 'sistemas de vapor', 'sistemas de geracao de vapor', 'sistemas de geração de vapor', 'projeto de caldeiras', 'projeto de caldeiraria de vapor', 'engenharia de vapor', 'tubulacao de vapor', 'tubulação de vapor', 'distribuicao de vapor industrial', 'distribuição de vapor industrial', 'aquecimento industrial a vapor', 'caldeira nr13', 'inspecao nr13 caldeira', 'inspeção nr13 caldeira', 'manutencao nr13', 'tratamento de agua para caldeira', 'tratamento de água para caldeira', 'queimador industrial caldeira', 'economizador de caldeira', 'caldeiras e geradores de vapor industriais'],
    'empresas de compressores': ['compressores', 'ar comprimido', 'compressor', 'compressor de ar', 'compressores de ar', 'casa do compressor', 'loja de compressores', 'compressores industriais', 'compressor industrial', 'compressor parafuso', 'compressor de parafuso', 'compressor pistão', 'compressor pistao', 'compressor alternativo', 'compressor centrífugo', 'compressor centrifugo', 'compressor odontológico', 'compressor odontologico', 'compressor automotivo', 'compressor para pintura', 'compressor pneumático', 'compressor pneumatico', 'compressor isento de óleo', 'compressor isento de oleo', 'compressor oil free', 'oil free compressor', 'compressor schulz', 'compressor atlas copco', 'compressor chicago pneumatic', 'compressor ingersoll rand', 'compressor pressure', 'compressor wayne', 'manutenção de compressores', 'manutencao de compressores', 'reparo de compressores', 'peças para compressores', 'pecas para compressores', 'aluguel de compressor', 'locação de compressor', 'locacao de compressor', 'rede de ar comprimido', 'projeto de ar comprimido', 'secador de ar comprimido', 'filtro de ar comprimido'],
    'empresas de bombas hidráulicas': ['bombas hidraulicas', 'bombas hidráulicas', 'bomba de agua', 'bomba de água', 'motobomba', 'motobombas', 'empresa de bombas hidráulicas', 'casa das bombas', 'loja de bombas', 'bombas centrífugas', 'bomba centrifuga', 'bomba centrífuga', 'bombas submersas', 'bomba submersa', 'bomba submersível', 'bomba submersivel', 'bombas de recalque', 'bomba de recalque', 'bomba pressurizadora', 'bomba pressurizadora residencial', 'pressurizador de água', 'pressurizador de agua', 'bomba dosadora', 'bombas dosadoras', 'bomba peristáltica', 'bomba peristaltica', 'bomba de engrenagens', 'bomba de pistão', 'bomba de pistao', 'bomba para piscina', 'bombas para piscina', 'bomba para irrigação', 'bombas para irrigacao', 'bomba industrial', 'bombas industriais', 'manutenção de bombas hidráulicas', 'manutencao de bombas hidraulicas', 'reparo de bombas', 'rebobinamento de motores de bomba', 'bomba schneider', 'bomba ksb', 'bomba weg', 'bomba grundfos', 'casa de bomba projeto'],
    'empresas de saneamento': ['saneamento', 'tratamento de agua', 'tratamento de água', 'esgoto', 'tratamento de esgoto', 'estação de tratamento de água', 'estacao de tratamento de agua', 'eta', 'estação de tratamento de esgoto', 'estacao de tratamento de esgoto', 'ete', 'projetos de saneamento', 'consultoria em saneamento', 'engenharia sanitária', 'engenharia sanitaria', 'engenharia ambiental', 'rede de água', 'rede de esgoto', 'rede coletora de esgoto', 'rede de distribuição de água', 'rede de distribuicao de agua', 'saneamento básico', 'saneamento basico', 'saneamento ambiental', 'saneamento rural', 'saneamento urbano', 'tratamento de efluentes', 'tratamento de efluentes industriais', 'estação elevatória de esgoto', 'estacao elevatoria de esgoto', 'reuso de água', 'reuso de agua', 'tratamento de lodo', 'desidratação de lodo', 'desidratacao de lodo', 'sistema de abastecimento', 'concessionária de saneamento', 'concessionaria de saneamento', 'parceria público privada saneamento', 'ppp saneamento', 'manutenção de redes de saneamento', 'manutencao de redes de saneamento', 'caça vazamentos', 'detecção de vazamentos saneamento'],
    'empresas de terraplanagem': ['terraplanagem', 'terraplenagem', 'movimento de terra', 'movimentação de terra', 'movimentacao de terra', 'empresa de terraplanagem', 'empresa de terraplenagem', 'serviços de terraplanagem', 'servicos de terraplanagem', 'aterro', 'aterro compactado', 'aterro de terreno', 'corte e aterro', 'compactação de solo', 'compactacao de solo', 'limpeza de terreno', 'preparação de terreno', 'preparacao de terreno', 'desmatamento de terreno', 'destocamento', 'escavação', 'escavacao', 'escavações', 'escavacoes', 'escavação de fundação', 'escavacao de fundacao', 'remoção de entulho', 'remocao de entulho', 'remoção de terra', 'remocao de terra', 'transporte de terra', 'transporte de entulho', 'aluguel de escavadeira', 'aluguel de retroescavadeira', 'aluguel de motoniveladora', 'locação de máquinas pesadas', 'locacao de maquinas pesadas', 'rolo compactador locação', 'caminhão basculante', 'caminhao basculante', 'pá carregadeira', 'pa carregadeira', 'patrol motoniveladora', 'serviços de drenagem', 'servicos de drenagem'],
    'empresas de pavimentação': ['pavimentacao', 'pavimentação', 'asfalto', 'pavimento', 'empresa de pavimentação', 'serviços de pavimentação', 'servicos de pavimentacao', 'pavimentação asfáltica', 'pavimentacao asfaltica', 'pavimentação rígida', 'pavimentacao rigida', 'pavimentação flexível', 'pavimentacao flexivel', 'pavimentação intertravada', 'pavimentacao intertravada', 'piso intertravado', 'pavimentação de ruas', 'pavimentacao de ruas', 'pavimentação urbana', 'pavimentacao urbana', 'pavimentação de estradas', 'pavimentacao de estradas', 'recapeamento asfáltico', 'recapeamento asfaltico', 'recapeamento de vias', 'micro revestimento', 'micro revestimento asfáltico', 'tapa buracos', 'tapa-buracos', 'massa asfáltica', 'massa asfaltica', 'cbuq', 'concreto betuminoso usinado a quente', 'pintura de ligação', 'imprimação asfáltica', 'imprimacao asfaltica', 'usina de asfalto pavimentação', 'pavimentação industrial', 'pavimentação de pátios', 'pavimentacao de patios', 'pavimentação de estacionamentos', 'demarcação viária', 'demarcacao viaria', 'sinalização horizontal'],
    'concreteiras': ['concreteira', 'concreteiras', 'concreto', 'concreto usinado', 'usina de concreto', 'fornecimento de concreto', 'distribuidora de concreto', 'concreto bombeado', 'bombeamento de concreto', 'caminhão betoneira', 'caminhao betoneira', 'caminhão bomba de concreto', 'concreto fck 20', 'concreto fck 25', 'concreto fck 30', 'concreto fck 35', 'concreto fck 40', 'concreto estrutural', 'concreto leve', 'concreto pesado', 'concreto auto adensável', 'concreto auto adensavel', 'concreto branco', 'concreto colorido', 'concreto polido', 'concreto desempolado', 'concreto magro', 'concreto rolado', 'concreto projetado', 'concreto premoldado', 'concreto pré-moldado', 'pré-moldado de concreto', 'argamassa pronta', 'argamassa estabilizada', 'concreto para fundação', 'concreto para fundacao', 'concreto para piso', 'concreto para laje', 'concreto para sapata', 'concreto usinado dosado', 'central dosadora de concreto', 'central de concreto'],
    'usinas de asfalto': ['usina de asfalto', 'usinas de asfalto', 'fabrica de asfalto', 'fábrica de asfalto', 'fabricante de asfalto', 'producao de asfalto', 'produção de asfalto', 'asfaltadora', 'asfaltadoras', 'industria de asfalto', 'indústria de asfalto', 'usina de cap', 'cap asfaltico', 'cimento asfaltico', 'cimento asfáltico', 'massa asfaltica', 'massa asfáltica', 'concreto asfaltico', 'concreto asfáltico', 'cbuq', 'usina de cbuq', 'asfalto usinado', 'industria de pavimentacao', 'indústria de pavimentação', 'empresa de pavimentacao asfaltica', 'usina de mistura asfaltica', 'usina movel de asfalto', 'usina fixa de asfalto', 'asfaltamento industrial', 'industria de emulsao asfaltica', 'emulsao asfaltica', 'emulsão asfáltica', 'industria de ligante asfaltico', 'distribuidora de asfalto', 'industria de microrrevestimento', 'industria de tapa buraco', 'industria de recapeamento', 'industria de pre misturado a frio', 'pmf', 'industria de mastique asfaltico', 'asfalto polimerico', 'asfalto modificado'],
    'pedras e mármores': ['pedras e marmores', 'pedras e mármores', 'marmoraria', 'marmorarias', 'marmore', 'mármore', 'granito', 'granitos', 'marmore e granito', 'mármore e granito', 'marmoraria industrial', 'beneficiamento de marmore', 'beneficiamento de mármore', 'beneficiamento de granito', 'industria de marmore', 'indústria de mármore', 'industria de granito', 'indústria de granito', 'rochas ornamentais', 'industria de rochas ornamentais', 'pedreira', 'pedreiras', 'pedras decorativas', 'pedras naturais', 'pedras para revestimento', 'pedras para piso', 'pedra sao tome', 'pedra são tomé', 'pedra goias', 'pedra hijau', 'pedra ferro', 'quartzito', 'industria de quartzito', 'silestone', 'marmore italiano', 'marmore carrara', 'mármore carrara', 'marmore travertino', 'onix', 'ônix', 'ardosia', 'ardósia', 'industria de ardosia', 'marmoraria de bancadas', 'marmoraria de cozinha', 'industria de pisos de marmore', 'revestimento de pedras', 'marmore sintético'],
    'granitos': ['granito', 'granitos', 'industria de granito', 'indústria de granito', 'beneficiamento de granito', 'marmoraria de granito', 'granito preto', 'granito branco', 'granito verde', 'granito amarelo', 'granito vermelho', 'granito ubatuba', 'granito sao gabriel', 'granito verde ubatuba', 'granito branco siena', 'granito amarelo florenca', 'granito preto sao gabriel', 'granito verde butterfly', 'granito azul bahia', 'granito imperial', 'granito imperial gold', 'granito amarelo ornamental', 'granito branco ceara', 'granito preto absoluto', 'granito caesar', 'granito juparana', 'granito juparaná', 'industria de granito ornamental', 'pedreira de granito', 'beneficiadora de granito', 'serraria de granito', 'polimento de granito', 'tear de granito', 'industria de chapas de granito', 'distribuidor de granito', 'exportador de granito', 'granito para bancadas', 'granito para piso', 'granito para escada', 'granito para parede'],
    'empresas de esquadrias': ['esquadrias', 'janelas', 'portas', 'esquadria de aluminio', 'esquadria de alumínio', 'empresa de esquadrias', 'fábrica de esquadrias', 'fabrica de esquadrias', 'casa das esquadrias', 'esquadrias residenciais', 'esquadrias comerciais', 'esquadrias industriais', 'esquadrias sob medida', 'esquadrias de pvc', 'esquadrias pvc', 'esquadrias de aço', 'esquadrias de aco', 'esquadrias de madeira', 'esquadrias premium', 'esquadrias acústicas', 'esquadrias acusticas', 'esquadrias térmicas', 'esquadrias termicas', 'esquadrias com vidro', 'janelas de aluminio', 'janelas de alumínio', 'janelas de pvc', 'janelas maxim ar', 'janelas maximar', 'janelas de correr', 'janelas basculantes', 'janelas pivotantes', 'porta balcão', 'porta balcao', 'porta camarão', 'porta camarao', 'porta de correr alumínio', 'porta de correr aluminio', 'esquadrias para hospital', 'esquadrias para hotel', 'fachadas em vidro', 'fachadas vidro alumínio', 'fachada pele de vidro', 'pele de vidro', 'sistema brise', 'brises de alumínio'],
    'centros de distribuição': ['centro de distribuicao', 'centro de distribuição', 'cd', 'cds', 'armazenagem', 'logistica', 'logística', 'centro logístico', 'centro logistico', 'operador logístico', 'operador logistico', 'operadora logística', 'operadora logistica', 'armazém logístico', 'armazem logistico', 'armazém geral', 'armazem geral', 'depósito logístico', 'deposito logistico', 'galpão logístico', 'galpao logistico', 'condomínio logístico', 'condominio logistico', 'fulfillment', 'fulfillment center', 'fulfillment ecommerce', 'cross docking', 'cross-docking', 'crossdocking', 'last mile', 'last-mile', 'transportadora', 'transportadora rodoviária', 'transportadora rodoviaria', 'transportadora de cargas', 'transportadora de cargas fracionadas', 'transportadora de cargas lotação', 'gestão de armazéns', 'gestao de armazens', 'wms', 'sistema wms', 'separação de pedidos', 'separacao de pedidos', 'picking e packing', 'picking', 'packing', 'movimentação de cargas logística', 'movimentacao de cargas logistica', 'logística e distribuição', 'logistica e distribuicao'],
    'centros automotivos': ['centro automotivo', 'centros automotivos', 'auto center', 'autocenter', 'auto-center', 'centro auto', 'centro de servicos automotivos', 'centro de serviços automotivos', 'centro automotivo multimarcas', 'centro automotivo completo', 'mecanica automotiva', 'mecânica automotiva', 'oficina mecanica', 'oficina mecânica', 'oficina multimarcas', 'oficina automotiva', 'mecanica multimarcas', 'mecânica multimarcas', 'manutencao automotiva', 'manutenção automotiva', 'revisao automotiva', 'revisão automotiva', 'troca de oleo automotiva', 'troca de óleo automotiva', 'alinhamento e balanceamento automotivo', 'suspensao automotiva', 'suspensão automotiva', 'freios automotivo', 'injecao eletronica automotiva', 'injeção eletrônica automotiva', 'diagnostico automotivo', 'diagnóstico automotivo', 'scanner automotivo', 'auto eletrica centro automotivo', 'centro de pneus auto center', 'mecanica geral automotiva', 'mecânica geral automotiva', 'centro de manutencao veicular', 'centro de manutenção veicular', 'oficina de carros centro automotivo', 'centro automotivo express', 'centro automotivo 24h', 'centro automotivo premium', 'oficina de revisao'],
    'funilarias': ['funilaria', 'lanternagem', 'pintura automotiva', 'chapeacao', 'chapeação', 'casa da funilaria', 'mundo da funilaria', 'rei da funilaria', 'império da funilaria', 'funilaria e pintura', 'funilaria e pintura automotiva', 'oficina de funilaria', 'oficina lanternagem', 'lanternagem e pintura', 'pintura de carros', 'casa da pintura automotiva', 'pintura automotiva premium', 'martelinho de ouro', 'martelinho de ouro funilaria', 'reparo de carroceria', 'reparo de para-choque', 'reparo de para choque', 'reparo de pintura', 'polimento automotivo', 'polimento e cristalização', 'cristalização de pintura', 'cristalizacao de pintura', 'pintura premium', 'pintura express', 'funilaria express', 'funilaria pesada', 'funilaria caminhão', 'funilaria caminhao', 'funilaria moto', 'funilaria de moto', 'oficina mecânica e funilaria', 'reparação automotiva funilaria', 'reparacao automotiva funilaria'],
    // ===== BELEZA FALTANTES =====
    'esmaltarias': ['esmaltaria', 'nail bar', 'unhas', 'manicure', 'esmaltaria premium', 'esmaltaria express', 'esmaltaria boutique', 'casa das unhas', 'mundo das unhas', 'rei das unhas', 'império das unhas', 'casa da manicure', 'manicure e pedicure', 'manicure premium', 'pedicure', 'pé e mão', 'unhas em gel', 'unhas de gel loja', 'unhas em fibra', 'alongamento de unhas', 'extensão de unhas', 'extensao de unhas', 'unhas postiças', 'unhas postiças loja', 'unhas decoradas', 'nail design', 'nail art', 'nail studio', 'studio de unhas', 'studio nails', 'esmalte em gel', 'esmalte tradicional', 'casa do esmalte', 'esmaltaria infantil', 'spa para os pés', 'spa para as mãos', 'esmaltaria gourmet', 'unhas premium boutique'],
    'cabeleireiros infantis': ['cabeleireiro', 'cabeleireiro infantil', 'salao infantil', 'salao kids', 'salão kids', 'hair kids', 'corte infantil', 'cabeleireiro kids', 'barbearia infantil', 'corte para criancas', 'corte para crianças', 'beauty kids'],
    'espaços de beleza': ['espaco de beleza', 'beauty center', 'centro de beleza', 'studio beauty', 'beauty studio', 'beleza studio', 'studio beleza', 'salao beauty', 'salão beauty', 'centro estetico', 'centro estético', 'spa e beleza'],
    'studios de maquiagem': ['studio de maquiagem', 'estudio de maquiagem', 'estúdio de maquiagem', 'studios de maquiagem', 'maquiadora', 'maquiadores', 'maquiador', 'maquiagem', 'maquiagem profissional', 'maquiagem profissional sob encomenda', 'maquiagem para noivas', 'maquiagem para casamento', 'maquiagem para festa', 'maquiagem para festas', 'maquiagem social', 'maquiagem editorial', 'maquiagem artistica', 'maquiagem artística', 'maquiagem cinematografica', 'maquiagem cinematográfica', 'maquiagem para ensaio', 'maquiagem para ensaio fotografico', 'maquiagem para ensaio fotográfico', 'maquiagem para debutantes', 'maquiagem para 15 anos', 'aula de maquiagem', 'aulas de maquiagem', 'curso de maquiagem', 'cursos de maquiagem', 'workshop de maquiagem', 'mua', 'mua brasil', 'beauty studio', 'beauty atelier', 'atelier de beleza', 'ateliê de beleza', 'casa da maquiagem', 'mundo da maquiagem', 'designer de sobrancelhas e maquiagem', 'visagismo', 'visagista', 'salao de maquiagem', 'salão de maquiagem'],

    // ===== HOSPEDAGEM FALTANTES =====
    'apart-hotéis': ['apart hotel', 'apart-hotel', 'apart hoteis', 'apart-hoteis', 'apart-hotéis', 'aparthotel', 'aparthotéis', 'flat', 'flats', 'flat hotel', 'hotel flat', 'flat residencial', 'flat servico', 'flat serviço', 'flat com servicos', 'flat com serviços', 'residence', 'residences', 'residence hotel', 'hotel residence', 'extended stay', 'extended-stay', 'long stay', 'long-stay', 'apartamento por temporada', 'apartamentos por temporada', 'apartamento mobiliado', 'apartamentos mobiliados', 'condominio hoteleiro', 'condomínio hoteleiro', 'condo hotel', 'pool hoteleiro', 'apart service', 'apart-service', 'casa do flat', 'mundo do flat', 'apart hotel premium', 'apart hotel executivo', 'flat executivo', 'flat corporativo', 'corporate housing', 'aluguel temporada flat', 'aluguel mensal flat', 'apart turistico', 'apart turístico'],
    'bed and breakfast': ['bed and breakfast', 'bed & breakfast', 'b&b', 'bnb', 'b and b', 'pousada b&b', 'pousada bed and breakfast', 'pousada com cafe da manha', 'pousada com café da manhã', 'casa de hospedes', 'casa de hóspedes', 'casa de hospedagem', 'pousada familiar', 'pousada charme', 'pousada de charme', 'pousada boutique', 'pousada com cafe', 'pousada com café', 'pousada cafe da manha incluso', 'pousada café da manhã incluso', 'casa de campo hospedagem', 'casa de campo b&b', 'casa colonial hospedagem', 'casa historica hospedagem', 'casa histórica hospedagem', 'inn', 'guesthouse', 'guest house', 'hospedagem domiciliar', 'hospedagem em casa de familia', 'hospedagem em casa de família', 'home stay', 'homestay', 'casa familia hospedagem', 'casa família hospedagem', 'pousada residencial', 'pousada urbana', 'pousada rural b&b', 'casa do bed and breakfast'],
    'camping e glamping': ['camping', 'campings', 'glamping', 'glampings', 'acampamento', 'acampamentos', 'area de camping', 'área de camping', 'parque de camping', 'campismo', 'sitio de camping', 'sítio de camping', 'fazenda camping', 'glamping de luxo', 'glamping premium', 'glamping ecologico', 'glamping ecológico', 'glamping na natureza', 'camping selvagem', 'camping na praia', 'camping na montanha', 'camping no campo', 'camping ecologico', 'camping ecológico', 'camping rustico', 'camping rústico', 'casa do campista', 'mundo do camping', 'cabana camping', 'tenda camping', 'tenda safari', 'safari tent', 'casa do glamping', 'glamping fazenda', 'glamping com piscina', 'glamping na serra', 'glamping pet friendly', 'aluguel de barraca', 'aluguel de trailer', 'parque de campismo', 'rv park', 'parque de motorhomes', 'parque para trailer'],
    'chalés e cabanas': ['chale', 'chalé', 'chales', 'chalés', 'cabana', 'cabanas', 'chale para alugar', 'chalé para alugar', 'aluguel de chale', 'aluguel de chalé', 'aluguel de cabana', 'aluguel de cabanas', 'pousada chale', 'pousada chalé', 'pousada de chales', 'pousada de chalés', 'casa de chales', 'casa de chalés', 'condominio de chales', 'condomínio de chalés', 'condominio de cabanas', 'condomínio de cabanas', 'chales na serra', 'chalés na serra', 'chales na montanha', 'chalés na montanha', 'chales na praia', 'chalés na praia', 'chales no campo', 'chalés no campo', 'cabana na praia', 'cabana na montanha', 'cabana na serra', 'cabana ecologica', 'cabana ecológica', 'cabana rustica', 'cabana rústica', 'eco chale', 'eco-chalé', 'eco cabana', 'mini chale', 'mini chalé', 'tiny house', 'tiny houses', 'mountain cabin', 'log cabin', 'casa de madeira hospedagem', 'casa de campo hospedagem chale'],
    'hostels': ['hostel', 'hostels', 'albergue', 'albergues', 'pousada hostel', 'hostel boutique', 'hostel premium', 'hostel central', 'hostel central de viagens', 'hostel mochileiro', 'hostel para mochileiros', 'hostel beach', 'hostel praia', 'hostel hospedagem', 'hospedagem compartilhada', 'hospedagem economica', 'hospedagem econômica', 'pousada economica', 'pousada economica jovem', 'youth hostel', 'hostel youth', 'hostel ecolodge', 'eco hostel', 'hostel design', 'hostel sustentavel', 'hostel familiar', 'hostel com piscina', 'hostel rooftop', 'hostel social', 'casa de hospedes', 'casa de hospedagem', 'pensao hostel', 'hostel internacional'],
    'hotéis fazenda': ['fazenda', 'hotel fazenda', 'fazenda hotel', 'turismo rural', 'fazenda turistica', 'fazenda turística', 'turismo rural hotel', 'pousada rural', 'hotel rural', 'pousada fazenda', 'resort rural', 'fazenda turismo'],
    'motéis': ['motel', 'moteis', 'motel premium', 'motel luxo', 'motel suite', 'motel hotel', 'love motel', 'love hotel', 'motel boutique', 'motel temático', 'motel tematico', 'motel deluxe', 'motel vip', 'motel express', 'motel 24 horas', 'motel rota', 'motel rodoviario', 'motel rodovia', 'motel beira de estrada', 'motel premium suites', 'motel suite presidencial', 'motel hidromassagem', 'motel piscina', 'motel jacuzzi', 'motel sauna', 'motel romantico', 'motel para casais', 'motel privacidade', 'motel encontros', 'motel conforto', 'motel exclusivo', 'motel discreto', 'motel sofisticado'],
    'resorts': ['resort', 'resorts', 'resort all inclusive', 'resort all-inclusive', 'all inclusive resort', 'mega resort', 'resort de luxo', 'resort 5 estrelas', 'resort de praia', 'resort de montanha', 'eco resort', 'eco-resort', 'resort ecologico', 'resort spa', 'spa resort', 'resort family', 'resort familiar', 'resort temático', 'resort tematico', 'resort tudo incluso', 'resort tudo incluido', 'resort de selva', 'resort safari', 'resort golf', 'resort golfe', 'resort com parque aquatico', 'resort fazenda', 'resort all', 'resort hotel', 'resort holiday', 'resort beach club', 'resort exclusivo', 'resort premium'],

    // ===== ESPORTE E LAZER FALTANTES =====
    'estúdios de pilates': ['estudio de pilates', 'estúdio de pilates', 'estudios de pilates', 'estúdios de pilates', 'pilates', 'studio pilates', 'studio de pilates', 'pilates studio', 'casa do pilates', 'mundo do pilates', 'pilates solo', 'pilates aparelhos', 'pilates aparelho', 'pilates contemporaneo', 'pilates contemporâneo', 'pilates classico', 'pilates clássico', 'pilates terapeutico', 'pilates terapêutico', 'pilates funcional', 'pilates clinico', 'pilates clínico', 'pilates reformer', 'reformer pilates', 'pilates cadillac', 'pilates barrel', 'pilates chair', 'mat pilates', 'pilates tower', 'pilates aereo', 'pilates aéreo', 'aulas de pilates', 'aula de pilates', 'instrutor de pilates', 'instrutora de pilates', 'fisioterapia e pilates', 'pilates para idosos', 'pilates para gestantes', 'pilates personal', 'personal pilates', 'pilates ortopedico', 'pilates ortopédico', 'pilates fitness', 'pilates premium', 'centro de pilates'],
    'estúdios de yoga': ['estudio de yoga', 'estúdio de yoga', 'estudios de yoga', 'estúdios de yoga', 'yoga', 'ioga', 'yoga studio', 'studio de yoga', 'casa do yoga', 'casa de yoga', 'mundo do yoga', 'yoga shala', 'shala', 'yogashala', 'aula de yoga', 'aulas de yoga', 'aula de ioga', 'instrutor de yoga', 'instrutora de yoga', 'professor de yoga', 'professora de yoga', 'hatha yoga', 'ashtanga yoga', 'vinyasa yoga', 'iyengar yoga', 'yin yoga', 'kundalini yoga', 'bikram yoga', 'hot yoga', 'power yoga', 'yoga restaurativa', 'yoga aerea', 'yoga aérea', 'aerial yoga', 'yoga para gestantes', 'yoga para iniciantes', 'yoga prenatal', 'yoga pré-natal', 'yoga e meditacao', 'yoga e meditação', 'meditacao e yoga', 'meditação e yoga', 'centro de yoga', 'centro de ioga', 'espaco de yoga', 'espaço de yoga', 'yoga therapy', 'yoga terapeutica', 'yoga terapêutica', 'yoga e pilates'],
    'arenas de futebol society': ['futebol society', 'society', 'soçaite', 'soçaity', 'quadra de futebol', 'quadras de futebol', 'arena de futebol', 'arena society', 'arena de society', 'arenas society', 'campo de futebol society', 'campo society', 'campos society', 'campo de futebol 7', 'futebol 7', 'fut 7', 'futebol sete', 'campo de fut 7', 'arena fut 7', 'arena de fut 7', 'aluguel quadra society', 'aluguel campo society', 'reserva quadra society', 'arena multiuso futebol', 'arena indoor futebol', 'futebol indoor', 'campo sintetico', 'campo sintético', 'campo de grama sintetica', 'campo de grama sintética', 'quadra de grama sintetica', 'quadra de grama sintética', 'arena com grama sintetica', 'arena com grama sintética', 'centro esportivo society', 'complexo esportivo society', 'complexo de futebol society', 'racha society', 'pelada society', 'football society', 'futebol amador society', 'arena society premium', 'arena society coberta', 'arena society descoberta', 'arena indoor society'],
    'quadras de padel': ['padel', 'quadra de padel', 'quadras de padel', 'arena de padel', 'arena padel', 'centro de padel', 'clube de padel', 'academia de padel', 'escola de padel', 'aulas de padel', 'professor de padel', 'instrutor de padel', 'padel indoor', 'padel outdoor', 'padel arena', 'arena padel club', 'padel center', 'padel club', 'complexo de padel', 'centro esportivo padel', 'aluguel quadra padel', 'reserva quadra padel', 'arena multiuso padel', 'padel beach', 'padel academy', 'padel pro', 'padel sport', 'arenas padel', 'quadra padel coberta', 'quadra padel descoberta', 'racket club padel', 'padel & beach', 'arena indoor padel'],
    'quadras poliesportivas': ['quadra poliesportiva', 'quadras poliesportivas', 'quadra esportiva', 'quadra coberta', 'quadra de esportes', 'ginasio', 'ginásio', 'ginasio poliesportivo', 'ginásio poliesportivo', 'ginasio esportivo', 'ginásio de esportes', 'centro esportivo', 'centro de esportes', 'centro de treinamento esportivo', 'complexo esportivo', 'arena esportiva', 'arena poliesportiva', 'arena coberta', 'quadra de futsal', 'quadra de basquete', 'quadra de volei', 'quadra de vôlei', 'quadra society', 'quadra de tenis', 'quadra de tênis', 'quadra de areia', 'quadra de beach tennis', 'aluguel de quadra', 'aluguel quadra esportiva', 'locacao de quadra', 'locação de quadra', 'clube esportivo', 'praca esportiva', 'praça esportiva', 'parque esportivo', 'estadio', 'estádio', 'campo society', 'campo de futebol society', 'arena society', 'reserva de quadra', 'quadra coberta para eventos esportivos'],
    'baladas e casas noturnas': ['balada', 'baladas', 'casa noturna', 'casas noturnas', 'boate', 'boates', 'nightclub', 'night club', 'nightclubs', 'club noturno', 'clube noturno', 'danceteria', 'danceterias', 'club de dance', 'club de dança', 'discoteca', 'discotecas', 'casa de show', 'casa de shows', 'casa de show e balada', 'lounge club', 'lounge bar noturno', 'after hours', 'after party', 'club lgbt', 'club gay', 'club universitario', 'club universitário', 'sertanejo balada', 'sertanejo club', 'eletronica club', 'eletrônica club', 'house club', 'pista de danca', 'pista de dança', 'casa de ritmos', 'casa de funk', 'casa de samba', 'casa de pagode', 'club premium', 'club exclusivo', 'club vip', 'open bar balada', 'casa de eventos noturnos'],
    'casas de show': ['show', 'casa de show', 'casa de espetaculos', 'espaco de shows', 'espaço de shows', 'palco para eventos', 'casa de eventos musicais', 'venue musical', 'venue de eventos', 'espaco musical', 'espaço musical'],
    'cinemas': ['cinema', 'cinemas', 'multiplex', 'multiplex cinema', 'sala de cinema', 'salas de cinema', 'cinema multiplex', 'rede de cinema', 'cinema de shopping', 'cinema 3d', 'cinema imax', 'imax', 'cinema 4d', 'cinema xd', 'cinema premium', 'cinema vip', 'sala vip cinema', 'cine', 'cines', 'cineplex', 'cinemark', 'cinepolis', 'cinépolis', 'kinoplex', 'centerplex', 'moviecom', 'cine arte', 'cinema arte', 'cinema independente', 'cinema cult', 'cinema autoral', 'cinema de bairro', 'mostra de cinema', 'sessao de cinema', 'sessão de cinema', 'projecao de cinema', 'projeção de cinema', 'auditorio cinema', 'auditório cinema', 'cinema drive in', 'drive in cinema', 'cinema ao ar livre'],
    'parques aquáticos': ['parque aquatico', 'parque aquático', 'parques aquaticos', 'parques aquáticos', 'water park', 'waterpark', 'aqua park', 'aquapark', 'thermas', 'termas aquaticas', 'termas aquáticas', 'complexo aquatico', 'complexo aquático', 'parque tematico aquatico', 'parque temático aquático', 'toboagua', 'tobogã', 'tobogan', 'tobogás', 'piscinas', 'piscina com ondas', 'piscina de ondas', 'rio lento aquatico', 'rio lento aquático', 'parque aquatico infantil', 'parque aquático infantil', 'clube aquatico', 'clube aquático', 'resort aquatico', 'resort aquático', 'hotel parque aquatico', 'parque aquatico coberto', 'parque aquatico ao ar livre', 'parque aquatico familiar', 'parque com piscinas', 'kid park aquatico', 'splash park', 'water world', 'water resort', 'parque aquatico premium', 'aquaparque'],
    'parques de diversões': ['parque', 'parque de diversoes', 'parque tematico', 'parque de aventuras', 'parque recreativo', 'entretenimento familiar', 'diversao familiar', 'diversão familiar', 'parque recreativo infantil'],
    'pesque e pague': ['pesque e pague', 'pesque pague', 'pesque-pague', 'pesqueiro', 'pesqueiros', 'pesca esportiva', 'pesca recreativa', 'pesca pague', 'parque de pesca', 'lago de pesca', 'açude de pesca', 'tanque de pesca', 'pesqueiro tilapia', 'pesqueiro tilápia', 'pesqueiro tambaqui', 'pesqueiro pacu', 'pesqueiro carpa', 'pesqueiro dourado', 'pesqueiro pintado', 'rancho de pesca', 'sitio com pesca', 'sítio com pesca', 'fazenda com pesca', 'pesqueiro restaurante', 'pesqueiro com restaurante', 'pesqueiro familiar', 'pesqueiro day use', 'pesqueiro com chales', 'pesqueiro com chalés', 'pesqueiro 24h', 'pesqueiro day use familiar', 'clube de pesca', 'pesqueiro premium', 'pesque solte', 'pesque-solte', 'pesque e solte', 'aluguel de caiaque pesca', 'pousada com pesqueiro', 'parque de pesca esportiva', 'recanto de pesca'],
    'bowling': ['bowling', 'boliche', 'casa de boliche', 'casa de bowling', 'pista de boliche', 'pista de bowling', 'pistas de boliche', 'pistas de bowling', 'centro de boliche', 'centro de bowling', 'bowling center', 'bowling club', 'clube de boliche', 'clube de bowling', 'arena de boliche', 'arena de bowling', 'shopping bowling', 'salão de boliche', 'salao de boliche', 'bolicheria', 'bowling alley', 'bowling lounge', 'bowling bar', 'boliche e diversao', 'boliche e diversão', 'boliche family', 'boliche kids', 'boliche infantil', 'jogos de boliche', 'aluguel de pista de boliche', 'centro de entretenimento bowling', 'cosmic bowling', 'bowling neon', 'bowling festas', 'casa de festa boliche', 'bowling profissional'],
    'karting': ['karting', 'kart', 'karts', 'kartodromo', 'kartódromo', 'kartodromos', 'kartódromos', 'pista de kart', 'pistas de kart', 'corrida de kart', 'aluguel de kart', 'locacao de kart', 'locação de kart', 'kart indoor', 'kart outdoor', 'kart eletrico', 'kart elétrico', 'kart a gasolina', 'kart profissional', 'kart amador', 'kart infantil', 'kart kids', 'go kart', 'go-kart', 'gokart', 'arena de kart', 'arena kart', 'centro de kart', 'parque kart', 'kart park', 'kart racing', 'kart competicao', 'kart competição', 'campeonato de kart', 'escola de kart', 'kart escola', 'pista profissional kart', 'pista de corrida kart', 'kartodromo coberto', 'pista coberta kart', 'kart family'],
    'escape rooms': ['escape', 'escape room', 'sala de fuga', 'sala de escape', 'jogo de fuga', 'escape game', 'adventure room', 'jogo de escape', 'mystery room', 'sala de enigmas'],

    // ===== AGRO FALTANTES =====
    'aviários': ['aviario', 'aviário', 'aviarios', 'aviários', 'avicultura', 'avicola', 'avícola', 'granja', 'granjas', 'granja de aves', 'granja de frango', 'granja de galinha', 'granja de postura', 'granja de corte', 'granja avicola', 'granja avícola', 'criacao de aves', 'criação de aves', 'criadouro de aves', 'criacao de frango', 'criação de frango', 'criacao de galinha', 'criação de galinha', 'incubatorio', 'incubatório', 'incubadora de aves', 'matrizeiro de aves', 'producao de ovos', 'produção de ovos', 'galpao avicola', 'galpão avícola', 'integradora avicola', 'integradora avícola', 'avicultor', 'avicultores', 'aviario industrial', 'aviário industrial', 'aviario familiar', 'aviario caipira', 'aviário caipira', 'criatorio de aves', 'criatório de aves', 'fazenda avicola', 'fazenda avícola'],
    'beneficiadoras de arroz': ['beneficiadora de arroz', 'engenho de arroz', 'beneficiamento de arroz', 'engenho de arroz industrial', 'arrozeira', 'beneficiamento de graos'],
    'beneficiadoras de café': ['beneficiadora', 'torrefacao', 'beneficiadora de cafe', 'beneficiamento de cafe', 'beneficiamento de cafe industrial', 'torrefacao e beneficiamento', 'cooperativa de cafe', 'processadora de cafe', 'torrefacao cafe', 'beneficio cafe industrial'],

    // ===== DISTRIBUIDORAS FALTANTES =====
    'distribuidoras de alimentos orgânicos': ['distribuidora de organicos', 'organicos atacado', 'alimentos organicos', 'distribuidora de alimentos orgânicos', 'distribuidor de alimentos orgânicos', 'distribuidores de alimentos orgânicos', 'distribuidoras de alimentos orgânicos'],
    'distribuidoras de alimentos sem glúten': ['distribuidora sem gluten', 'sem gluten', 'alimentos sem gluten', 'distribuidora de alimentos sem gluten', 'distribuidor de alimentos sem gluten', 'distribuidores de alimentos sem gluten', 'distribuidoras de alimentos sem gluten'],
    'distribuidoras de carnes nobres': ['distribuidora de carnes nobres', 'carnes premium', 'carnes importadas', 'distribuidor de carnes nobres', 'distribuidores de carnes nobres', 'distribuidoras de carnes nobres'],
    'distribuidoras de frango': ['distribuidora de frango', 'frango atacado', 'avicola', 'distribuidor de frango', 'distribuidores de frango', 'distribuidoras de frango'],
    'distribuidoras de frutas tropicais': ['distribuidora de frutas', 'frutas tropicais', 'frutas atacado', 'distribuidora de frutas tropicais', 'distribuidor de frutas tropicais', 'distribuidores de frutas tropicais', 'distribuidoras de frutas tropicais'],
    'distribuidoras de hortifrúti': ['distribuidora de hortifruti', 'hortifruti atacado', 'ceasa', 'distribuidora de hortifrúti', 'distribuidor de hortifruti', 'distribuidores de hortifruti', 'distribuidoras de hortifruti'],
    'distribuidoras de ingredientes para panificação': ['ingredientes para panificacao', 'insumos para padaria', 'farinha atacado', 'distribuidora de ingredientes para panificacao', 'distribuidor de ingredientes para panificacao', 'distribuidores de ingredientes para panificacao', 'distribuidoras de ingredientes para panificacao'],
    'distribuidoras de ingredientes para sorvete': ['ingredientes para sorvete', 'insumos para sorvete', 'distribuidora de ingredientes para sorvete', 'distribuidor de ingredientes para sorvete', 'distribuidores de ingredientes para sorvete', 'distribuidoras de ingredientes para sorvete'],
    'distribuidoras de insumos para restaurantes': ['insumos para restaurantes', 'atacado restaurante', 'food service', 'distribuidora de insumos para restaurantes', 'distribuidor de insumos para restaurantes', 'distribuidores de insumos para restaurantes', 'distribuidoras de insumos para restaurantes'],
    'distribuidoras de produtos para confeitaria': ['produtos para confeitaria', 'insumos confeitaria', 'distribuidora de produtos para confeitaria', 'distribuidor de produtos para confeitaria', 'distribuidores de produtos para confeitaria', 'distribuidoras de produtos para confeitaria'],
    'distribuidoras de suínos': ['distribuidora de suinos', 'suinos atacado', 'porco', 'distribuidora de suínos', 'distribuidor de suinos', 'distribuidores de suinos', 'distribuidoras de suinos'],
    'distribuidoras de ração animal': ['distribuidora de racao', 'racao atacado', 'racao animal', 'distribuidora de racao animal', 'distribuidor de racao animal', 'distribuidores de racao animal', 'distribuidoras de racao animal'],
    'distribuidoras de adubo': ['distribuidora de adubo', 'fertilizante', 'adubo atacado', 'distribuidor de adubo', 'distribuidores de adubo', 'distribuidoras de adubo'],
    'distribuidoras de eletrônicos': ['distribuidora de eletronicos', 'eletronicos atacado', 'distribuidora de eletrônicos', 'distribuidor de eletrônicos', 'distribuidores de eletrônicos', 'distribuidoras de eletrônicos'],

    // ===== FORNECEDORES FALTANTES =====
    'fornecedores de descartáveis para food service': ['descartaveis food service', 'embalagens descartaveis', 'descartaveis restaurante', 'embalagens para delivery', 'descartaveis para restaurante', 'descartáveis para restaurante', 'copos descartaveis food service'],
    'fornecedores de embalagens para food service': ['embalagens food service', 'embalagens para restaurante', 'embalagens para delivery fornecedor', 'caixas para restaurante', 'embalagens para restaurante fornecedor'],
    'fornecedores de equipamentos para cozinha': ['equipamentos para cozinha', 'cozinha industrial', 'equipamento gastronomico', 'equipamentos gastronomicos fornecedor', 'cozinha profissional equipamentos', 'maquinas para restaurante'],
    'fornecedores de equipamentos para panificação': ['equipamentos para panificacao', 'forno industrial', 'maquinas para padaria', 'maquinas para panificacao', 'máquinas para panificação', 'forno para padaria', 'equipamentos de confeitaria'],

    // ===== AUTOMOTIVO FALTANTES =====
    'retíficas de motores': ['retifica de motores', 'retífica de motores', 'retificas de motores', 'retíficas de motores', 'retifica', 'retífica', 'retifica automotiva', 'retífica automotiva', 'retifica de motor diesel', 'retífica de motor diesel', 'retifica de motor gasolina', 'retifica de motor flex', 'motor retificado', 'motor retificado a venda', 'recondicionamento de motor', 'recondicionamento de motores', 'reparo de motor automotivo', 'preparacao de motor', 'preparação de motor', 'preparador de motores', 'centro de retifica', 'centro de retífica', 'retifica de blocos', 'retifica de cabecotes', 'retífica de cabeçotes', 'plaina de cabecote', 'plaina de cabeçote', 'retifica de virabrequim', 'retifica de bielas', 'retifica de comando de valvulas', 'retífica de comando de válvulas', 'mandrilhamento de blocos', 'reconstrucao de motor', 'reconstrução de motor', 'oficina de retifica', 'oficina retifica', 'centro automotivo retifica', 'retifica para diesel', 'retifica para caminhao', 'retifica para caminhão', 'retifica para tratores', 'retifica para motos', 'retifica para barcos', 'retifica para geradores', 'mecanica diesel retifica', 'mecânica diesel retífica'],
    'autovidros': ['autovidros', 'auto vidros', 'auto-vidros', 'vidro automotivo', 'vidros automotivos', 'para-brisa', 'parabrisa', 'parabrisas', 'troca de parabrisa', 'troca de para-brisa', 'reparo de parabrisa', 'reparo de para-brisa', 'instalacao de parabrisa', 'instalação de para-brisa', 'vidro lateral automotivo', 'vidro traseiro automotivo', 'vidro de carro', 'vidros de carro', 'troca de vidro automotivo', 'instalacao de vidro automotivo', 'instalação de vidro automotivo', 'vidro de caminhao', 'vidro de caminhão', 'vidro de van', 'vidro de utilitario', 'vidro de utilitário', 'autovidro express', 'reparo de trinca parabrisa', 'pelicula automotiva autovidros', 'película automotiva autovidros', 'insulfilm autovidros', 'autovidros 24 horas', 'borracha de parabrisa', 'borracha de para-brisa', 'colocacao de parabrisa', 'colocação de para-brisa', 'autovidros multimarcas', 'autovidros importados', 'vidro blindado automotivo', 'reparo trincas vidros automotivo', 'autovidros movel', 'autovidros móvel', 'centro de vidros automotivos'],
    'empresas de estética automotiva': ['estetica automotiva', 'estética automotiva', 'polimento automotivo', 'detailing', 'detalhamento automotivo', 'lavagem automotiva premium', 'lavagem detalhada', 'enceramento automotivo', 'cristalizacao de pintura', 'cristalização de pintura', 'vitrificacao automotiva', 'vitrificação automotiva', 'protecao de pintura', 'proteção de pintura', 'ppf protecao pintura', 'ppf proteção pintura', 'pelicula de protecao de pintura', 'película de proteção de pintura', 'descontaminacao de pintura', 'descontaminação de pintura', 'higienizacao interna automotiva', 'higienização interna automotiva', 'higienizacao de bancos', 'higienização de bancos', 'limpeza de estofado automotivo', 'aplicacao de selante', 'aplicação de selante', 'aplicacao de cera', 'aplicação de cera', 'estetica veicular', 'estética veicular', 'centro de estetica automotiva', 'centro de estética automotiva', 'estudio de detailing', 'estúdio de detailing', 'detailing premium', 'detailing show car', 'envelopamento estetico', 'envelopamento estético', 'reparo de pintura estetica', 'reparo de pintura estética', 'martelinho de ouro estetica', 'martelinho de ouro estética', 'estetica para motos', 'estética para motos'],
    'empresas de instalação de gnv': ['gnv', 'gás natural veicular', 'gas natural veicular', 'kit gnv', 'instalacao de gnv', 'instalação de gnv', 'instalacao de kit gnv', 'instalação de kit gnv', 'oficina de gnv', 'oficina autorizada gnv', 'centro de gnv', 'manutencao de gnv', 'manutenção de gnv', 'inspecao gnv', 'inspeção gnv', 'inspecao veicular gnv', 'inspeção veicular gnv', 'cilindro gnv', 'recarga gnv', 'troca de cilindro gnv', 'reteste de cilindro gnv', 'instalador de gnv', 'instalador autorizado gnv', 'kit 5 geracao gnv', 'kit 5 geração gnv', 'redutor de pressao gnv', 'redutor de pressão gnv', 'gnv para taxis', 'gnv para uber', 'gnv para frotas', 'transformacao gnv', 'transformação gnv', 'conversao para gnv', 'conversão para gnv', 'oficina conversao gnv', 'oficina conversão gnv', 'centro de instalacao gnv', 'centro de instalação gnv', 'gnv autorizado', 'inmetro gnv'],
    'oficinas especializadas em motos': ['oficina de motos', 'oficina de moto', 'oficinas de motos', 'mecanica de motos', 'mecânica de motos', 'mecanica de moto', 'motocicletas oficina', 'oficina motocicletas', 'oficina especializada em motos', 'oficina especializada em motocicletas', 'oficina autorizada moto', 'mecanico de motos', 'mecânico de motos', 'manutencao de motos', 'manutenção de motos', 'revisao de motos', 'revisão de motos', 'troca de oleo moto', 'troca de óleo moto', 'reparo de motos', 'centro especializado motos', 'oficina de motos esportivas', 'oficina de motos custom', 'oficina de motos importadas', 'oficina honda moto', 'oficina yamaha moto', 'oficina suzuki moto', 'oficina kawasaki moto', 'oficina bmw motorrad', 'oficina harley davidson', 'oficina ducati moto', 'oficina triumph moto', 'eletrica de moto', 'elétrica de moto', 'injecao eletronica moto', 'injeção eletrônica moto', 'pneus para moto oficina', 'oficina de moto 24 horas', 'oficina de scooter', 'mecanica para motos custom'],
    'oficinas especializadas em caminhões': ['oficina de caminhoes', 'oficina de caminhões', 'oficina de caminhao', 'oficina de caminhão', 'mecanica de caminhoes', 'mecânica de caminhões', 'mecanica de caminhao', 'mecânica de caminhão', 'mecanica diesel', 'mecânica diesel', 'oficina diesel', 'oficina especializada em caminhoes', 'oficina especializada em caminhões', 'centro de servicos para caminhoes', 'centro de serviços para caminhões', 'manutencao de caminhoes', 'manutenção de caminhões', 'revisao de caminhao', 'revisão de caminhão', 'oficina volvo caminhao', 'oficina scania caminhao', 'oficina mercedes caminhao', 'oficina iveco caminhao', 'oficina volkswagen caminhao', 'oficina ford caminhao', 'oficina daf caminhao', 'oficina man caminhao', 'pecas e servicos caminhao', 'peças e serviços caminhão', 'manutencao de frota de caminhoes', 'reparo de motor diesel', 'injecao bosch diesel', 'injeção bosch diesel', 'oficina de carretas', 'oficina para frota pesada', 'mecanica para veiculos pesados', 'mecânica para veículos pesados', 'oficina veiculos pesados', 'oficina veículos pesados', 'reparo de freio caminhao', 'reparo de embreagem caminhao', 'borracharia para caminhoes oficina'],
    'lojas de baterias automotivas': ['baterias automotivas', 'bateria automotiva', 'bateria de carro', 'bateria automotiva loja', 'loja de baterias', 'loja de bateria', 'lojas de bateria automotiva', 'centro de baterias', 'comercio de baterias automotivas', 'comércio de baterias automotivas', 'venda de baterias automotivas', 'baterias para carros', 'baterias para motos loja', 'baterias para caminhoes loja', 'baterias para caminhões loja', 'baterias estacionarias loja', 'baterias estacionárias loja', 'bateria moura loja', 'bateria heliar loja', 'bateria zetta loja', 'bateria duralight loja', 'bateria pioneer loja', 'bateria automotiva 24 horas', 'troca de bateria automotiva', 'instalacao de bateria automotiva', 'instalação de bateria automotiva', 'recarga de bateria automotiva', 'teste de bateria automotiva', 'baterias seladas automotivas', 'baterias agm automotivas', 'baterias para frota', 'comercio de pilhas e baterias automotivas', 'distribuicao de baterias automotivas', 'distribuição de baterias automotivas', 'bateria entrega 24 horas', 'baterias para utilitarios', 'baterias para utilitários', 'baterias caminhonete', 'centro especializado baterias', 'baterias delivery', 'autopeca baterias'],
    'lojas de escapamentos': ['escapamentos', 'escapamento', 'loja de escapamentos', 'lojas de escapamentos', 'centro de escapamentos', 'casa do escapamento', 'casa dos escapamentos', 'mundo do escapamento', 'rei do escapamento', 'escapamento esportivo', 'escapamento esportivo automotivo', 'ponteira de escapamento', 'ponteiras de escapamento', 'troca de escapamento', 'instalacao de escapamento', 'instalação de escapamento', 'reparo de escapamento', 'solda de escapamento', 'fabricacao de escapamento', 'fabricação de escapamento', 'escapamento personalizado', 'escapamento esportivo moto', 'escapamento esportivo carro', 'catalisador', 'catalisadores', 'troca de catalisador', 'reciclagem de catalisador', 'compra de catalisador', 'sonda lambda escapamento', 'reparo de coletor de escape', 'silencioso automotivo', 'silenciosos automotivo', 'tubulacao de escape', 'tubulação de escape', 'escapamento inox', 'escapamento aço inox', 'escape esportivo', 'escapamento mangueta', 'centro automotivo escapamento', 'oficina escapamentos', 'comercio de escapamentos', 'comércio de escapamentos'],
    'lojas de amortecedores': ['amortecedores', 'amortecedor', 'loja de amortecedores', 'lojas de amortecedores', 'casa do amortecedor', 'casa dos amortecedores', 'mundo do amortecedor', 'rei do amortecedor', 'troca de amortecedores', 'instalacao de amortecedores', 'instalação de amortecedores', 'centro de amortecedores', 'comercio de amortecedores', 'comércio de amortecedores', 'amortecedor automotivo', 'amortecedor de carro', 'amortecedor de moto', 'amortecedor de caminhao', 'amortecedor de caminhão', 'amortecedor traseiro', 'amortecedor dianteiro', 'amortecedor a gas', 'amortecedor a gás', 'suspensao automotiva', 'suspensão automotiva', 'centro de suspensao', 'centro de suspensão', 'reforma de suspensao', 'reforma de suspensão', 'molas automotivas', 'molas helicoidais', 'molas espirais', 'molas para carros', 'molas para caminhao', 'molas para caminhão', 'kit suspensao', 'kit suspensão', 'kit suspensao esportiva', 'kit suspensão esportiva', 'amortecedor cofap', 'amortecedor monroe', 'amortecedor sachs', 'amortecedor nakata', 'oficina suspensao', 'oficina suspensão', 'autocenter suspensao'],

    // ===== MÍDIA E PRODUÇÃO =====
    'estúdios de fotografia': ['estudio de fotografia', 'estúdio de fotografia', 'estudios de fotografia', 'estúdios de fotografia', 'estudio fotografico', 'estúdio fotográfico', 'fotografia', 'fotografo', 'fotógrafo', 'fotografos', 'fotógrafos', 'fotografo profissional', 'fotógrafo profissional', 'fotografia profissional', 'fotografia de casamento', 'fotografo de casamento', 'fotógrafo de casamento', 'fotografia de gestante', 'fotografia gestante', 'fotografia newborn', 'newborn fotografia', 'fotografia infantil', 'fotografo infantil', 'fotógrafo infantil', 'fotografia de produto', 'fotografo de produto', 'fotografia gastronomica', 'fotografia gastronômica', 'fotografia de eventos', 'fotografia corporativa', 'fotografia publicitaria', 'fotografia publicitária', 'fotografia editorial', 'book fotografico', 'book fotográfico', 'ensaio fotografico', 'ensaio fotográfico', 'estudio de book', 'estúdio de book', 'estudio profissional fotografia', 'estúdio profissional fotografia', 'fotografia de moda', 'fotografo de moda', 'fotógrafo de moda', 'estudio fotografia 360', 'estúdio fotografia 360'],
    'produtoras de vídeo': ['produtora de video', 'produtora de vídeo', 'produtoras de video', 'produtoras de vídeo', 'video', 'vídeo', 'video producao', 'vídeo produção', 'producao audiovisual', 'produção audiovisual', 'audiovisual', 'casa de producao audiovisual', 'casa de produção audiovisual', 'filmagem', 'filmagens', 'casa de filmagem', 'estudio de filmagem', 'estúdio de filmagem', 'producao de video', 'produção de vídeo', 'video corporativo', 'vídeo corporativo', 'video institucional', 'vídeo institucional', 'video publicitario', 'vídeo publicitário', 'video commercial', 'video aerea com drone', 'vídeo aérea com drone', 'producao com drone', 'produção com drone', 'producao de comerciais', 'produção de comerciais', 'producao de filmes', 'produção de filmes', 'producao para youtube', 'produção para youtube', 'produtora de conteudo', 'produtora de conteúdo', 'producao para redes sociais', 'produção para redes sociais', 'producao de documentarios', 'produção de documentários', 'edicao de video', 'edição de vídeo', 'estudio de pos producao', 'estúdio de pós-produção', 'motion graphics estudio', 'motion graphics estúdio', 'producao audiovisual completa'],
    'estúdios de gravação': ['estudio de gravacao', 'estúdio de gravação', 'estudios de gravacao', 'estúdios de gravação', 'gravacao musical', 'gravação musical', 'casa de gravacao', 'casa de gravação', 'estudio musical', 'estúdio musical', 'estudio de musica', 'estúdio de música', 'gravacao de musica', 'gravação de música', 'producao musical', 'produção musical', 'produtor musical', 'estudio de producao musical', 'estúdio de produção musical', 'estudio de mixagem', 'estúdio de mixagem', 'mixagem e masterizacao', 'mixagem e masterização', 'masterizacao', 'masterização', 'estudio de masterizacao', 'estúdio de masterização', 'estudio profissional de gravacao', 'estúdio profissional de gravação', 'estudio analogico', 'estúdio analógico', 'estudio digital', 'estúdio digital', 'home studio profissional', 'gravacao de voz', 'gravação de voz', 'estudio de locucao', 'estúdio de locução', 'locucao profissional', 'locução profissional', 'gravacao de jingle', 'gravação de jingle', 'jingle producao', 'jingle produção', 'gravacao de podcast', 'gravação de podcast', 'estudio de podcast', 'estúdio de podcast', 'gravacao de banda', 'gravação de banda', 'gravacao de single', 'gravação de single'],

    // ===== ARTESANATO E LOJAS ESPECIAIS =====
    'lojas de artesanato': ['artesanato', 'artesanal', 'loja de artesanato', 'lojas de artesanato', 'casa do artesanato', 'mundo do artesanato', 'rei do artesanato', 'casa de artesanato', 'comercio de artesanato', 'comércio de artesanato', 'artesanato regional', 'artesanato brasileiro', 'artesanato indigena', 'artesanato indígena', 'artesanato em madeira', 'artesanato em ceramica', 'artesanato em cerâmica', 'artesanato em barro', 'artesanato em tecido', 'artesanato em couro', 'artesanato em palha', 'artesanato em fibras naturais', 'artesanato em vidro', 'artesanato em macrame', 'artesanato em macramê', 'biscuit artesanato', 'porcelana fria artesanato', 'feltro artesanato', 'crochê artesanato', 'croche artesanato', 'tricô artesanato', 'trico artesanato', 'bordado artesanato', 'patchwork artesanato', 'lembrancinhas artesanais', 'feira de artesanato', 'mercado de artesanato', 'cooperativa de artesaos', 'cooperativa de artesãos', 'feira do artesao', 'feira do artesão', 'casa de cultura artesanato', 'galeria de artesanato', 'casa do bordado', 'loja de cestaria'],
    'antiquários': ['antiquario', 'antiquário', 'antiquarios', 'antiquários', 'antiguidades', 'loja de antiguidades', 'lojas de antiguidades', 'comercio de antiguidades', 'comércio de antiguidades', 'casa de antiguidades', 'mundo das antiguidades', 'rei das antiguidades', 'moveis antigos', 'móveis antigos', 'mobiliario antigo', 'mobiliário antigo', 'pecas antigas', 'peças antigas', 'pecas raras', 'peças raras', 'colecionismo', 'casa de colecionismo', 'comercio de pecas raras', 'comércio de peças raras', 'antiguidades europeias', 'antiguidades brasileiras', 'antiguidades art deco', 'antiguidades art noveau', 'antiguidades coloniais', 'porcelanas antigas', 'cristais antigos', 'pratarias antigas', 'pratarias de prata', 'relogios antigos', 'relógios antigos', 'discos de vinil antiquario', 'discos de vinil antiquário', 'maquinas antigas', 'máquinas antigas', 'objetos vintage', 'antiquario vintage', 'antiquário vintage', 'objetos retro', 'objetos retrô', 'memorabilia loja', 'casa de leilao antiguidades', 'casa de leilão antiguidades'],
    'brechós': ['brecho', 'brechó', 'brechos', 'brechós', 'roupa usada', 'roupas usadas', 'segunda mao', 'segunda mão', 'second hand', 'second-hand', 'brecho fashion', 'brechó fashion', 'brecho premium', 'brechó premium', 'brecho de luxo', 'brechó de luxo', 'brecho de marca', 'brechó de marca', 'brecho online', 'brechó online', 'brecho fisico', 'brechó físico', 'brecho infantil', 'brechó infantil', 'brecho masculino', 'brechó masculino', 'brecho feminino', 'brechó feminino', 'brecho vintage', 'brechó vintage', 'brecho retro', 'brechó retrô', 'troca de roupas brecho', 'troca de roupas brechó', 'consignado roupas brecho', 'consignado brechó', 'bazar de roupas', 'bazar beneficente roupas', 'bazar permanente', 'comercio de roupas usadas', 'comércio de roupas usadas', 'closet sharing brecho', 'troca-troca de roupas', 'roupa de marca usada', 'sebo de roupas', 'roupas de grife usadas'],
    'lojas de instrumentos musicais': ['instrumentos musicais', 'loja de instrumentos musicais', 'lojas de instrumentos musicais', 'loja de musica', 'lojas de musica', 'lojas de música', 'casa da musica', 'casa da música', 'mundo da musica', 'mundo da música', 'casa do musico', 'casa do músico', 'rei da musica', 'rei da música', 'instrumentos de corda', 'instrumentos de sopro', 'instrumentos de percussao', 'instrumentos de percussão', 'instrumentos eletronicos', 'instrumentos eletrônicos', 'violao', 'violão', 'guitarra', 'guitarras', 'baixo musical', 'contrabaixo musical', 'bateria musical', 'percussao musical', 'percussão musical', 'piano', 'pianos', 'teclado musical', 'teclados musicais', 'orgao musical', 'órgão musical', 'sax musical', 'saxofone', 'flauta loja', 'clarinete loja', 'trompete loja', 'cavaquinho loja', 'ukulele loja', 'cordas para violao', 'cordas para guitarra', 'amplificadores musicais', 'amplificador para guitarra', 'pedaleira para guitarra', 'microfones para musica', 'caixas de som musical'],
    'lojas de artigos religiosos': ['religiosos', 'artigos religiosos', 'loja religiosa', 'lojas religiosas', 'loja de artigos religiosos', 'lojas de artigos religiosos', 'casa religiosa', 'casa de artigos religiosos', 'mundo religioso', 'imagens sacras', 'imagens religiosas', 'loja sacra', 'lojas sacras', 'artigos sacros', 'loja de santos', 'casa dos santos', 'produtos sacros loja', 'loja de artigos catolicos', 'loja de artigos católicos', 'artigos para igrejas', 'artigos liturgicos', 'artigos litúrgicos', 'parameria', 'paramentaria', 'loja de bibliografia religiosa', 'biblias loja', 'bíblias loja', 'rosarios loja', 'rosários loja', 'tercos loja', 'terços loja', 'medalhas religiosas', 'cruzes e crucifixos loja', 'imagens em gesso religiosas', 'imagens em resina religiosas', 'imagens em madeira religiosas', 'velas religiosas loja', 'incensos loja', 'casa do romeiro', 'casa do peregrino', 'loja catolica', 'loja católica', 'loja evangelica', 'loja evangélica', 'casa do evangelico', 'casa do evangélico', 'loja de artigos esotericos', 'loja de artigos esotéricos', 'casa esoterica', 'casa esotérica', 'casa de umbanda artigos', 'loja de artigos para candomble'],
    'lojas de produtos orgânicos': ['produtos organicos', 'produtos orgânicos', 'organicos', 'orgânicos', 'loja de produtos organicos', 'loja de produtos orgânicos', 'lojas de produtos organicos', 'lojas de produtos orgânicos', 'casa de produtos organicos', 'casa de produtos orgânicos', 'mercado organico', 'mercado orgânico', 'feira organica', 'feira orgânica', 'emporio organico', 'empório orgânico', 'sacolao organico', 'sacolão orgânico', 'hortifruti organico', 'hortifrúti orgânico', 'frutas organicas', 'frutas orgânicas', 'verduras organicas', 'verduras orgânicas', 'legumes organicos', 'legumes orgânicos', 'cesta organica', 'cesta orgânica', 'cesta de organicos', 'alimentos organicos', 'alimentos orgânicos', 'produtos certificados organicos', 'produtos sem agrotoxico', 'produtos sem agrotóxico', 'agroecologico', 'agroecológico', 'biodinamicos', 'biodinâmicos', 'casa do organico', 'casa do orgânico', 'natural shop organico', 'organic store', 'organic shop', 'organic market'],
    'lojas de relógios': ['relogios', 'relógios', 'loja de relogios', 'loja de relógios', 'lojas de relogios', 'lojas de relógios', 'relojoaria', 'relojoarias', 'casa do relogio', 'casa do relógio', 'mundo do relogio', 'mundo do relógio', 'rei do relogio', 'rei do relógio', 'imperio do relogio', 'império do relógio', 'comercio de relogios', 'comércio de relógios', 'relogios masculinos', 'relógios masculinos', 'relogios femininos', 'relógios femininos', 'relogios infantis', 'relógios infantis', 'relogios esportivos', 'relógios esportivos', 'relogios smart', 'smartwatch loja', 'relogios suiços', 'relógios suíços', 'relogios premium', 'relógios premium', 'relogios importados', 'relógios importados', 'rolex loja', 'tag heuer loja', 'omega loja', 'casio loja', 'seiko loja', 'orient relogio', 'mondaine loja', 'troca de bateria de relogio', 'troca de pulseira de relogio', 'conserto de relogios', 'conserto de relógios', 'oficina de relojoaria', 'restauracao de relogios', 'restauração de relógios'],
    'lojas de lingerie': ['lingerie', 'lingeries', 'loja de lingerie', 'lojas de lingerie', 'casa de lingerie', 'mundo da lingerie', 'rei da lingerie', 'imperio da lingerie', 'império da lingerie', 'moda intima', 'moda íntima', 'moda intima feminina', 'moda íntima feminina', 'moda intima masculina', 'moda íntima masculina', 'roupa intima', 'roupa íntima', 'roupas intimas', 'roupas íntimas', 'sutia', 'sutiã', 'sutias', 'sutiãs', 'calcinha', 'calcinhas', 'cueca', 'cuecas', 'pijama', 'pijamas', 'camisola', 'camisolas', 'lingerie sensual', 'lingerie de luxo', 'lingerie premium', 'lingerie importada', 'lingerie plus size', 'lingerie infantil', 'corset', 'espartilho', 'cinta modeladora', 'cintas modeladoras', 'modelador feminino', 'liz lingerie', 'hope lingerie', 'duloren lingerie', 'sloggi lingerie', 'lingerie boutique', 'casa do sutia', 'casa do sutiã', 'lingerie noiva'],
    'lojas de louças e porcelanas': ['loucas', 'louças', 'porcelanas', 'porcelana', 'cristais', 'cristal', 'loja de loucas', 'loja de louças', 'lojas de loucas e porcelanas', 'lojas de louças e porcelanas', 'casa de loucas', 'casa de louças', 'casa da porcelana', 'mundo das porcelanas', 'rei da porcelana', 'casa de cristais', 'mundo dos cristais', 'porcelana fina', 'porcelana de luxo', 'porcelanas importadas', 'cristais importados', 'cristal premium', 'porcelana schmidt', 'porcelana noritake', 'porcelana wedgwood', 'cristal bohemia', 'cristal swarovski loja', 'baccarat loja', 'tramontina loja loucas', 'oxford porcelanas', 'jogo de jantar', 'jogos de jantar', 'aparelho de jantar', 'aparelhos de jantar', 'jogo de cha porcelana', 'jogo de chá porcelana', 'casa de tabuas e loucas', 'utilidades domesticas porcelanas', 'utilidades domésticas porcelanas', 'presentes em porcelana', 'casa do enxoval porcelanas', 'baixela de porcelana', 'baixela de cristal', 'pratos decorativos', 'taças de cristal'],
    'lojas de materiais hidráulicos': ['materiais hidraulicos', 'materiais hidráulicos', 'material hidraulico', 'material hidráulico', 'loja de materiais hidraulicos', 'loja de materiais hidráulicos', 'lojas de materiais hidraulicos', 'lojas de materiais hidráulicos', 'casa de materiais hidraulicos', 'comercio de materiais hidraulicos', 'comércio de materiais hidráulicos', 'tubos e conexoes', 'tubos e conexões', 'casa do tubo', 'casa das conexoes', 'casa das conexões', 'encanamento', 'encanamentos', 'material para encanamento', 'tubos pvc loja', 'tubos cpvc loja', 'tubos de cobre loja', 'tubos de ferro galvanizado', 'tubos pex', 'conexoes pvc loja', 'conexões pvc loja', 'conexoes de cobre loja', 'conexões de cobre loja', 'registros hidraulicos', 'registros hidráulicos', 'valvulas hidraulicas', 'válvulas hidráulicas', 'caixa dagua loja', 'caixa d\'água loja', 'reservatorio de agua loja', 'reservatório de água loja', 'bombas hidraulicas loja', 'bombas hidráulicas loja', 'metais sanitarios loja', 'metais sanitários loja', 'torneiras loja', 'chuveiros loja', 'duchas loja', 'sifoes loja', 'sifões loja', 'tigozi loja', 'tigre tubos', 'amanco tubos', 'casa de filtros e bombas hidraulicas'],
    'lojas de placas solares': ['placas solares', 'painel solar', 'energia solar', 'energia solar loja', 'fotovoltaica loja', 'sistema fotovoltaico', 'kit solar', 'energia solar equipamentos', 'kit fotovoltaico loja', 'sistema solar loja'],
    'lojas de sementes': ['sementes', 'mudas', 'loja de sementes', 'casa de sementes', 'mundo das sementes', 'rei das sementes', 'império das sementes', 'sementes para horta', 'sementes para jardim', 'sementes orgânicas', 'sementes organicas', 'sementes hortaliças', 'sementes hortalicas', 'sementes de flores', 'sementes de gramíneas', 'sementes de graminea', 'sementes para gramado', 'sementes para pasto', 'sementes para pastagem', 'sementes agrícolas', 'sementes agricolas', 'sementes de milho', 'sementes de soja', 'sementes de feijão', 'sementes de feijao', 'sementes de hortaliças', 'sementes selecionadas', 'sementes premium', 'sementes peletizadas', 'mudas frutíferas', 'mudas frutiferas', 'mudas ornamentais', 'mudas e sementes', 'casa das mudas', 'casa do produtor sementes', 'agrosementes', 'agrosementes loja', 'sementes para floricultura'],
    'lojas de equipamentos agrícolas': ['equipamentos agricolas', 'equipamentos agrícolas', 'maquinas agricolas', 'máquinas agrícolas', 'implementos agricolas', 'implementos agrícolas', 'loja de equipamentos agricolas', 'loja de máquinas agrícolas', 'revenda de maquinas agricolas', 'revenda de máquinas agrícolas', 'revendedor de implementos agricolas', 'concessionaria agricola', 'concessionária agrícola', 'concessionario de tratores', 'concessionário de tratores', 'tratores e implementos', 'pulverizadores agricolas', 'pulverizadores agrícolas', 'colheitadeiras', 'colhedeiras', 'plantadeiras', 'plantadeira agricola', 'plantadeira agrícola', 'semeadoras', 'roçadeiras', 'rocadeiras', 'enfardadeiras', 'silos para fazenda loja', 'distribuidora de fertilizantes loja', 'pecas para tratores', 'peças para tratores', 'pecas para colheitadeira', 'peças para colheitadeira', 'pecas agricolas', 'peças agrícolas', 'oleo lubrificante agricola loja', 'óleo lubrificante agrícola loja', 'kit irrigacao loja', 'kit irrigação loja', 'maquinas john deere', 'máquinas john deere', 'maquinas case', 'máquinas case', 'maquinas valtra', 'máquinas valtra', 'maquinas new holland', 'máquinas new holland', 'maquinas massey ferguson', 'máquinas massey ferguson', 'loja de pulverizadores', 'lojas de equipamentos agropecuarios'],
    'adegas e distribuidoras de vinhos': ['adega', 'adegas', 'vinho', 'vinhos', 'vinicola', 'vinícola', 'vinicolas', 'vinícolas', 'espumante', 'espumantes', 'enoteca', 'enotecas', 'vinoteca', 'vinhoteca', 'sommelier', 'distribuidora de vinhos', 'distribuidor de vinhos', 'wine', 'wine shop', 'wine store', 'wine bar', 'wine club', 'wine house', 'importadora de vinhos', 'casa do vinho', 'casa dos vinhos', 'casa de vinhos', 'mundo do vinho', 'rei do vinho', 'imperio do vinho', 'império do vinho', 'wine bar e adega', 'adega premium', 'adega boutique', 'adega importados', 'vinhos importados', 'vinhos finos', 'vinhos premium', 'vinhos selecionados', 'vinhos chilenos', 'vinhos argentinos', 'vinhos italianos', 'vinhos franceses', 'vinhos portugueses', 'vinhos espanhóis', 'vinhos brasileiros', 'casa do espumante', 'champagne', 'casa do champagne', 'destilados e vinhos', 'cave de vinhos', 'emporio de vinhos', 'empório de vinhos', 'loja de vinhos'],
    'lojas de aquarismo': ['aquarismo', 'aquario', 'aquário', 'peixes ornamentais', 'casa do aquarismo', 'mundo do aquarismo', 'rei do aquarismo', 'império do aquarismo', 'casa do aquário', 'mundo do aquário', 'loja de aquarismo', 'casa de aquarismo', 'aquaristas', 'aquários e acessórios', 'aquarios e acessorios', 'peixes ornamentais loja', 'peixes para aquário', 'peixes tropicais', 'peixes marinhos', 'aquarismo marinho', 'aquarismo de água doce', 'aquarismo de agua doce', 'corais', 'corais loja', 'plantas para aquário', 'plantas aquáticas', 'plantas aquaticas', 'aquário plantado', 'aquario plantado', 'aquários sob medida', 'aquarios sob medida', 'casa dos peixes ornamentais', 'rações para peixes', 'racoes para peixes', 'filtros para aquário', 'iluminação para aquário', 'bombas para aquário', 'tetra peixe loja', 'beta peixe loja'],
    'lojas de câmeras de vigilância': ['cameras de vigilancia', 'câmeras de vigilância', 'cftv', 'monitoramento', 'casa da câmera de segurança', 'mundo do cftv', 'rei do cftv', 'império do cftv', 'loja de câmeras de segurança', 'loja de cameras de seguranca', 'casa de cftv', 'cftv loja', 'sistemas de monitoramento', 'sistemas de cftv', 'câmeras ip', 'cameras ip', 'câmeras analógicas', 'cameras analogicas', 'câmeras intelbras', 'intelbras loja', 'hikvision loja', 'dahua loja', 'gravadores dvr', 'dvr loja', 'nvr loja', 'kit cftv', 'kit câmeras de segurança', 'kit camera de seguranca', 'casa do alarme cftv', 'alarmes e cftv', 'sensores de presença loja', 'sensores e alarmes', 'instalação de câmeras loja', 'monitoramento residencial', 'monitoramento comercial', 'monitoramento 24h', 'cerca elétrica loja', 'cerca eletrica loja', 'controle de acesso loja'],
    // ===== CONSTRUÇÃO FALTANTES =====
    'construtoras de casas de madeira': ['casa de madeira', 'casas de madeira', 'construtora de casa de madeira', 'obra em madeira', 'wood frame', 'casa em wood frame', 'clt cross laminated timber', 'clt', 'madeira engenheirada', 'madeira macica', 'madeira maciça', 'log home', 'casa de log', 'chale de madeira', 'chalé de madeira', 'bangalo de madeira', 'bangalô de madeira', 'casa pre-fabricada de madeira', 'casa pré-fabricada de madeira', 'fabrica de casas de madeira', 'fábrica de casas de madeira', 'arquitetura em madeira', 'engenharia em madeira', 'sistema construtivo madeira', 'estrutura de madeira', 'painel de madeira', 'painel osb', 'tijolo ecologico de madeira', 'casa rustica', 'casa rústica', 'casa de campo', 'casa de praia em madeira', 'industrializado em madeira', 'obra a seco em madeira', 'casa modular de madeira', 'casa container e madeira'],
    'construtoras de casas em container': ['casa container', 'casa em container', 'container habitacional', 'construtora container', 'arquitetura container', 'casa de container', 'obra container', 'escritorio container', 'escritório container', 'modulo container', 'módulo container', 'container residencial', 'container comercial', 'container habitacao', 'container habitação', 'reforma de container', 'container customizado', 'container adaptado', 'container maritimo', 'container marítimo', 'projeto container', 'engenharia container', 'steel frame e container', 'offgrid container', 'pousada container', 'hotel container', 'kit container', 'container pronto', 'fabrica de containers', 'casa pre-fabricada container', 'container residencia', 'container moradia', 'container casa pronta', 'container sob medida', 'loft container', 'studio container', 'flat container', 'quiosque container', 'projetos em container', 'edificacao container', 'casa em modulo container'],
    'construtoras de casas modulares': ['modular', 'casa modular', 'casas modulares', 'construtora modular', 'obra modular', 'sistema modular', 'modulo habitacional', 'módulo habitacional', 'construcao modular', 'construção modular', 'arquitetura modular', 'engenharia modular', 'casa em modulos', 'casa em módulos', 'modulos pre-fabricados', 'módulos pré-fabricados', 'casa container', 'steel frame modular', 'wood frame modular', 'fabrica de casas modulares', 'fábrica de casas modulares', 'industrializacao modular', 'industrialização modular', 'projeto modular', 'casa pronta modular', 'expansao modular', 'expansão modular', 'habitacao modular', 'habitação modular', 'construtora industrializada', 'modular building', 'modular house', 'kit casa modular', 'casa pronta entrega', 'modulos residenciais', 'módulos residenciais', 'casa industrializada modular', 'habitacao industrializada', 'construcao em modulos', 'construção em módulos', 'habitacao industrializada modular'],
    'construtoras de casas pré-fabricadas': ['casa pre-fabricada', 'casa pré-fabricada', 'casas pre-fabricadas', 'casas pré-fabricadas', 'pre-fabricado', 'pré-fabricado', 'casa modular', 'casas modulares', 'construtora pre-fabricada', 'construtora pré-fabricada', 'fabrica de casas', 'fábrica de casas', 'casa industrializada', 'casas industrializadas', 'sistema construtivo pre-fabricado', 'casa pronta', 'casa de madeira pre-fabricada', 'casa container pre-fabricada', 'steel frame pre-fabricado', 'wood frame pre-fabricado', 'casa modular pre-fabricada', 'obra pre-fabricada', 'engenharia pre-fabricada', 'casa rapida', 'casa rápida', 'construcao pre-fabricada', 'construção pré-fabricada', 'industrializacao habitacional', 'industrialização habitacional'],
    'construtoras de estruturas de aço': ['estrutura de aco', 'estrutura de aço', 'estruturas metalicas', 'estruturas metálicas', 'galpao em aco', 'galpão em aço', 'construtora de galpoes', 'construtora de galpões', 'aço estrutural', 'aco estrutural', 'engenharia metalica', 'engenharia metálica', 'obra em estrutura metalica', 'obra em estrutura metálica', 'telhado metalico', 'telhado metálico', 'mezanino metalico', 'mezanino metálico', 'perfis metalicos', 'perfis metálicos', 'steel deck', 'tesoura metalica', 'cobertura metalica', 'cobertura metálica', 'fabricante de estruturas', 'montagem de estruturas', 'serralheria industrial', 'caldeiraria', 'ponte rolante', 'aco galvanizado', 'aço galvanizado'],
    'construtoras de obras industriais': ['construtora industrial', 'obras industriais', 'construcao industrial', 'construção industrial', 'galpao industrial', 'galpão industrial', 'fabrica industrial', 'fábrica industrial', 'planta industrial', 'engenharia industrial', 'obra industrial', 'construtora de galpoes', 'construtora de galpões', 'instalacoes industriais', 'instalações industriais', 'montagem industrial', 'obra civil industrial', 'engenharia e montagem', 'construtora de plantas', 'planta fabril', 'edificacao industrial', 'edificação industrial', 'obras pesadas', 'infraestrutura industrial', 'engenharia de obras', 'estrutura industrial', 'retrofit industrial', 'engenharia de obras industriais', 'obra para fabrica', 'obra para fábrica', 'obra para galpao', 'obra para galpão', 'construcao de planta industrial', 'construção de planta industrial', 'construcao fabril', 'construção fabril', 'obra de galpao industrial', 'engenharia de galpoes'],
    'empresas de divisórias e forros': ['divisorias', 'divisórias', 'forro', 'forros', 'divisoria de vidro', 'divisória de vidro', 'empresa de divisórias', 'empresa de divisorias', 'casa das divisórias', 'casa de forros', 'instalação de divisórias', 'instalacao de divisorias', 'instalação de forros', 'instalacao de forros', 'divisória piso teto', 'divisória eucatex', 'divisória naval', 'divisoria naval', 'divisoria piso teto', 'divisória de drywall', 'divisoria de drywall', 'divisória dry wall', 'divisória escritório', 'divisoria escritorio', 'divisória corporativa', 'divisórias acústicas', 'divisorias acusticas', 'divisórias para empresa', 'divisórias para banheiro', 'divisória para banheiro', 'forro de gesso forros', 'forro pvc', 'forro de pvc', 'forro mineral', 'forro acústico', 'forro acustico', 'forro modular', 'forro removível', 'forro removivel', 'forro decorativo', 'forro 3d', 'rebaixamento de forro', 'forro de isopor', 'forro de madeira', 'casa do forro pvc', 'mundo das divisórias'],
    'empresas de reformas residenciais': ['reforma residencial', 'reformas residenciais', 'reforma', 'reforma de apartamento', 'empresa de reformas', 'empresa de reformas residenciais', 'serviços de reforma', 'servicos de reforma', 'reforma de casa', 'reforma de casas', 'reforma de cozinha', 'reforma de banheiro', 'reforma de quarto', 'reforma de sala', 'reforma de fachada', 'reforma de fachadas', 'reforma de telhado', 'reforma de telhados', 'reforma de varanda', 'reforma de área externa', 'reforma de area externa', 'reforma de piso', 'reforma elétrica', 'reforma eletrica', 'reforma hidráulica', 'reforma hidraulica', 'reforma predial', 'reformas prediais', 'reforma predial corporativa', 'pequenas reformas', 'reformas em geral', 'reformas e construções', 'reformas e construcoes', 'reforma sob medida', 'reforma com gerenciamento', 'gerenciamento de reformas', 'reforma turn key', 'reforma turn-key', 'reforma chave na mão', 'construtora de reformas', 'reformas premium', 'reforma express', 'remodelação de imóveis', 'remodelacao de imoveis'],
    'empresas de decoração de interiores': ['decoracao de interiores', 'decoração de interiores', 'design de interiores', 'decoracao', 'decoração', 'empresa de decoração', 'empresa de design de interiores', 'designer de interiores', 'decorador', 'decoradora', 'estúdio de design de interiores', 'estudio de design de interiores', 'arquitetura e decoração', 'arquitetura e decoracao', 'arquitetura de interiores', 'projeto de interiores', 'projetos de interiores', 'projeto de decoração', 'projeto de decoracao', 'consultoria em decoração', 'consultoria de decoração', 'consultoria em design de interiores', 'home decor', 'home decoração', 'home decoracao', 'decoração residencial', 'decoração comercial', 'decoração corporativa', 'decoração de lojas', 'decoração de escritórios', 'decoracao de escritorios', 'decoração de hotel', 'decoração de restaurante', 'decoração premium', 'decoração de luxo', 'decoração sob medida', 'decoração personalizada', 'home staging', 'redesign de ambientes', 'reforma e decoração', 'studio de interiores', 'studio decor', 'casa decor empresa'],
    // ===== TRANSPORTE FALTANTES =====
    'empresas de transporte refrigerado': ['frigorifico', 'transporte refrigerado', 'caminhao frigorifico', 'transporte de congelados', 'frigorifico sobre rodas', 'frigorífico sobre rodas', 'logistica refrigerada', 'logística refrigerada', 'caminhao refrigerado', 'caminhão refrigerado', 'logistica fria', 'transporte de alimentos refrigerados', 'cold chain logistica'],
    'empresas de transporte de valores': ['transporte de valores', 'carro forte', 'carros fortes', 'escolta armada', 'transporte de numerario', 'transporte de numerário', 'transporte de carga valiosa', 'logistica de valores', 'logística de valores', 'empresa de transporte de valores', 'empresas de transporte de valores', 'transporte de malotes bancarios', 'transporte de malotes bancários', 'transporte de joias', 'transporte de joias e metais preciosos', 'transporte de obras de arte', 'gestao de numerario', 'gestão de numerário', 'transporte de cofre', 'transporte de cofres', 'recolhimento de numerario', 'recolhimento de numerário', 'tesouraria movel', 'tesouraria móvel', 'servicos de seguranca patrimonial valores', 'serviços de segurança patrimonial valores', 'transporte blindado de valores', 'frota blindada de valores', 'recolhimento bancario', 'recolhimento bancário', 'transporte para banco', 'transporte para casa lotericas', 'transporte para casas lotéricas', 'logistica bancaria', 'logística bancária', 'transporte de cartoes magneticos', 'transporte de cartões magnéticos', 'fiel depositario valores', 'fiel depositário valores', 'transporte de talao de cheques', 'transporte de talão de cheques', 'transporte fiscal de valores', 'transporte de cofre forte', 'agencia transportadora de valores', 'agência transportadora de valores', 'transporte de valores autorizado pelo banco central'],
    'empresas de courier': ['courier', 'courier internacional', 'entrega expressa', 'servico de entregas', 'serviço de entregas', 'empresa de courier', 'serviço de courier', 'servico de courier', 'courier express', 'courier expresso', 'courier porta a porta', 'porta a porta', 'porta-a-porta', 'transporte expresso de documentos', 'transporte de documentos', 'envio de documentos internacional', 'envio internacional', 'envio internacional de encomendas', 'remessa internacional', 'remessa expressa', 'envio dhl', 'agente dhl', 'agente fedex', 'agente ups', 'fedex parceiro', 'tnt parceiro', 'parceiro dhl', 'parceiro fedex', 'remessa expressa internacional', 'envio de pequenas encomendas internacional', 'courier de amostras', 'courier para empresas', 'courier b2b', 'courier b2c', 'transporte expresso aéreo', 'transporte expresso aereo', 'frete aéreo expresso', 'frete aereo expresso', 'corredor aéreo', 'last mile courier', 'última milha', 'ultima milha', 'entrega same day', 'same day delivery courier', 'next day delivery'],
    'empresas de entrega expressa': ['entrega expressa', 'courier', 'same day delivery', 'serviço de entrega expressa', 'servico de entrega expressa', 'empresa de entregas', 'empresa de entregas rápidas', 'empresa de entregas rapidas', 'entregas expressas', 'entregas em mesmo dia', 'entrega no mesmo dia', 'entrega no mesmo dia same day', 'entrega imediata', 'entrega rápida', 'entrega rapida', 'entrega motoboy', 'motoboy entrega expressa', 'motofrete', 'serviço de motofrete', 'servico de motofrete', 'motoboy 24 horas', 'motoboy 24h', 'last mile', 'last-mile', 'última milha', 'ultima milha', 'logística da última milha', 'logistica da ultima milha', 'entregas urbanas', 'entregas locais', 'entregas para ecommerce', 'entregas para e-commerce', 'fulfillment ecommerce entregas', 'distribuição urbana', 'distribuicao urbana', 'entregas para restaurantes', 'entregas para farmácias', 'entregas para farmacias', 'entregas para lojas', 'entregas b2b', 'entregas b2c', 'entregas com rastreamento', 'entregas same day delivery', 'sedex empresa', 'transportadora urbana', 'entregas com frota dedicada'],
    'empresas de transporte escolar': ['transporte escolar', 'van escolar', 'van de transporte escolar', 'micro onibus escolar', 'micro ônibus escolar', 'frete escolar', 'transporte de estudantes', 'onibus escolar empresa'],

    // ===== ESCOLAS FALTANTES =====
    'escolas bilíngues': ['bilingue', 'escola bilingue', 'educacao bilingue', 'escola internacional', 'escola bilingual', 'colegio bilingue', 'colégio bilíngue', 'ensino bilingue', 'school bilingual', 'colegio internacional', 'escola international', 'escola bilingual education'],
    'escolas de ballet': ['escola de ballet', 'escolas de ballet', 'ballet', 'balé', 'bale', 'danca classica', 'dança clássica', 'escola de danca classica', 'escola de dança clássica', 'academia de ballet', 'academia de balé', 'centro de ballet', 'studio de ballet', 'estudio de ballet', 'estúdio de ballet', 'ballet infantil', 'ballet adulto', 'ballet kids', 'baby class ballet', 'baby ballet', 'ballet contemporaneo', 'ballet contemporâneo', 'ballet classico', 'ballet clássico', 'metodo royal ballet', 'método royal', 'metodo vaganova', 'método vaganova', 'metodo cuban', 'escola royal ballet', 'companhia de ballet', 'cia de ballet', 'professor de ballet', 'aulas de ballet', 'aula de ballet', 'curso de ballet', 'ballet para iniciantes', 'ballet avancado', 'ballet avançado', 'ballet jazz', 'jazz dance ballet', 'sapatilha de ballet', 'pre ballet', 'pré-ballet'],
    'escolas de dança de salão': ['escola de danca', 'escola de dança', 'escolas de danca', 'escolas de dança', 'danca de salao', 'dança de salão', 'salao de danca', 'salão de dança', 'academia de danca', 'academia de dança', 'studio de danca', 'studio de dança', 'estudio de danca', 'estúdio de dança', 'escola de zouk', 'zouk', 'forro', 'forró', 'escola de forro', 'escola de forró', 'aulas de forro', 'aulas de forró', 'samba', 'escola de samba', 'samba de gafieira', 'gafieira', 'aulas de samba', 'tango', 'aulas de tango', 'escola de tango', 'salsa', 'aulas de salsa', 'escola de salsa', 'bachata', 'aulas de bachata', 'kizomba', 'aulas de kizomba', 'merengue', 'cha cha cha', 'bolero', 'danca latina', 'dança latina', 'ritmos latinos', 'aulas de ritmos', 'aulas de zumba escola', 'escola de country', 'country dance'],
    'escolas de teatro': ['escola de teatro', 'escolas de teatro', 'teatro', 'teatros', 'artes cenicas', 'artes cênicas', 'curso de teatro', 'cursos de teatro', 'oficina de teatro', 'oficinas de teatro', 'workshop de teatro', 'curso de atuacao', 'curso de atuação', 'aulas de teatro', 'aula de teatro', 'estudio de teatro', 'estúdio de teatro', 'studio de atuacao', 'studio de atuação', 'studio de atores', 'centro de teatro', 'cia de teatro', 'companhia de teatro', 'grupo de teatro', 'curso livre de teatro', 'teatro infantil', 'teatro infantojuvenil', 'teatro adulto', 'teatro para criancas', 'teatro para crianças', 'curso de interpretacao', 'curso de interpretação', 'curso de drama', 'curso de comedia', 'curso de comédia', 'improvisacao teatral', 'improvisação teatral', 'curso de improvisacao', 'tecnica meisner', 'técnica meisner', 'metodo stanislavski', 'método stanislavski', 'curso preparatorio teatro', 'curso preparatório teatro', 'casa de cultura teatro', 'arte dramatica', 'arte dramática', 'expressao corporal teatral'],
    'escolas técnicas': ['escola tecnica', 'escola técnica', 'escolas tecnicas', 'escolas técnicas', 'ensino tecnico', 'ensino técnico', 'curso tecnico', 'curso técnico', 'cursos tecnicos', 'cursos técnicos', 'etec', 'etecs', 'cetec', 'cefet', 'senai', 'senac', 'colegio tecnico', 'colégio técnico', 'instituto tecnico', 'instituto técnico', 'instituto federal', 'if', 'ifes', 'ifsp', 'ifrs', 'instituto educacional tecnico', 'curso tecnico em enfermagem', 'curso tecnico em informatica', 'curso tecnico em informática', 'curso tecnico em administracao', 'curso tecnico em administração', 'curso tecnico em mecanica', 'curso tecnico em mecânica', 'curso tecnico em eletronica', 'curso tecnico em eletrônica', 'curso tecnico em eletrotecnica', 'curso tecnico em eletrotécnica', 'curso tecnico em logistica', 'curso tecnico em logística', 'curso tecnico em quimica', 'curso tecnico em química', 'curso tecnico em seguranca do trabalho', 'curso tecnico em segurança do trabalho', 'curso tecnico em edificacoes', 'curso tecnico em edificações', 'curso tecnico em radiologia', 'tecnologo', 'tecnólogo', 'curso superior tecnologico', 'curso superior tecnológico', 'escola profissionalizante', 'centro de formacao tecnica', 'centro de formação técnica'],
    'centros de educação infantil': ['educacao infantil', 'educação infantil', 'centro de educacao infantil', 'centro de educação infantil', 'centros de educacao infantil', 'centros de educação infantil', 'cei', 'ceis', 'creche', 'creches', 'creche escola', 'escola infantil', 'escolas infantis', 'colegio infantil', 'colégio infantil', 'maternal escola', 'jardim de infancia', 'jardim de infância', 'pre escola', 'pré-escola', 'pre-escola', 'pré escola', 'berçario', 'berçário', 'bercario', 'bercário', 'berçarios', 'baby school', 'kids school', 'escolinha infantil', 'escolinha', 'escolinhas', 'cmei', 'centro municipal de educacao infantil', 'centro municipal de educação infantil', 'creche particular', 'creche conveniada', 'creche escola particular', 'escola bilingue infantil', 'escola bilíngue infantil', 'colegio bilingue infantil', 'escola montessoriana', 'pedagogia waldorf infantil', 'centro infantil bilingue', 'creche em tempo integral', 'creche meio periodo', 'creche meio período'],

    // ===== FINANCEIRO =====
    'fintechs': ['fintech', 'fintechs', 'tecnologia financeira', 'tecnologias financeiras', 'pagamento digital', 'pagamentos digitais', 'banco digital', 'bancos digitais', 'banco virtual', 'neobank', 'neobanks', 'conta digital', 'conta digital pj', 'cartao digital', 'cartão digital', 'cartao virtual', 'cartão virtual', 'maquininha de cartao', 'maquininha de cartão', 'adquirente', 'subadquirente', 'gateway de pagamento', 'meio de pagamento', 'meios de pagamento', 'processadora de pagamentos', 'pix corporativo', 'pix empresarial', 'open finance', 'open banking', 'plataforma de pagamentos', 'fintech credito', 'fintech crédito', 'fintech emprestimo', 'fintech empréstimo', 'fintech investimento', 'fintech seguros', 'insurtech', 'wealthtech', 'regtech', 'crypto fintech', 'fintech b2b', 'fintech b2c', 'fintech pagamentos', 'fintech credito pessoal', 'fintech credito empresarial', 'banking as a service', 'baas', 'plataforma financeira saas', 'financeira digital', 'startup financeira'],

    // ===== EVENTOS FALTANTES =====
    'cerimonialistas': ['cerimonialista', 'cerimonialistas', 'cerimonial', 'cerimoniais', 'organizacao de casamentos', 'organização de casamentos', 'organizacao de eventos', 'organização de eventos', 'wedding planner', 'wedding planners', 'planejamento de casamento', 'assessoria de casamento', 'assessoria de eventos', 'assessoria cerimonial', 'consultoria de casamento', 'consultoria de eventos', 'cerimonialista de casamentos', 'cerimonialista de 15 anos', 'cerimonialista debutante', 'cerimonialista corporativo', 'cerimonialista bodas', 'cerimonialista bodas de casamento', 'mestre de cerimonias', 'mestre de cerimônias', 'cerimonia religiosa', 'cerimônia religiosa', 'cerimonia civil', 'cerimônia civil', 'celebrante de casamentos', 'celebrante', 'celebrante de uniao', 'celebrante de união', 'casa de cerimonias', 'casa de cerimônias', 'wedding designer', 'event designer', 'cerimonial premium', 'cerimonial gourmet', 'cerimonial completo', 'noiva planner', 'cerimonialista freelancer', 'organizacao de festa de 15 anos', 'organização de festa de 15 anos'],
    'decoradores de eventos': ['decorador de eventos', 'decoradores de eventos', 'decoracao de eventos', 'decoração de eventos', 'decoracao para eventos', 'decoração para eventos', 'cenografia', 'cenografo', 'cenógrafo', 'cenografia para eventos', 'cenografia para casamentos', 'cenografia para festas', 'decoracao de festa', 'decoração de festa', 'decoracao de casamento', 'decoração de casamento', 'decoracao de aniversario', 'decoração de aniversário', 'decoracao de 15 anos', 'decoração de 15 anos', 'decoracao de festa infantil', 'decoração de festa infantil', 'decoracao de festa corporativa', 'decoração de festa corporativa', 'decoradora de festas', 'decoradora de eventos', 'event design', 'event designer', 'design de eventos', 'arranjo floral evento', 'arranjos florais para eventos', 'flores para evento', 'mesa decorada eventos', 'painel personalizado evento', 'totem decorativo evento', 'decoracao tematica', 'decoração temática', 'festa tematica decoracao', 'festa temática decoração', 'decoracao boho', 'decoração boho', 'decoracao rustica', 'decoração rústica', 'decoracao classica', 'decoração clássica', 'decoracao moderna', 'decoração moderna', 'iluminacao de eventos', 'iluminação de eventos'],
    'salões de festas': ['salao de festas', 'salão de festas', 'saloes de festas', 'salões de festas', 'espaco para festas', 'espaço para festas', 'espacos para festas', 'espaços para festas', 'espaco de eventos', 'espaço de eventos', 'espacos de eventos', 'espaços de eventos', 'eventos', 'casa de festas', 'casa de eventos', 'salao para eventos', 'salão para eventos', 'salao para casamento', 'salão para casamento', 'salao para aniversario', 'salão para aniversário', 'salao para 15 anos', 'salão para 15 anos', 'salao infantil', 'salão infantil', 'salao de festa infantil', 'salão de festa infantil', 'buffet com salao', 'buffet com salão', 'salao com buffet', 'salão com buffet', 'salao de festas premium', 'salão de festas premium', 'espaco gourmet eventos', 'espaço gourmet eventos', 'galpao para eventos', 'galpão para eventos', 'sitio para eventos', 'sítio para eventos', 'chacara para eventos', 'chácara para eventos', 'fazenda para casamento', 'salao com piscina', 'salão com piscina', 'aluguel de salao', 'aluguel de salão', 'locacao de espaco para eventos', 'locação de espaço para eventos'],
    'organizadores de feiras': ['organizador de feiras', 'organizadores de feiras', 'feira de negocios', 'feira de negócios', 'feiras de negocios', 'feiras de negócios', 'exposicao', 'exposição', 'exposicoes', 'exposições', 'organizacao de feiras', 'organização de feiras', 'organizacao de exposicoes', 'organização de exposições', 'promotora de feiras', 'promotora de eventos', 'feira corporativa', 'feiras corporativas', 'feira do empreendedor', 'feira industrial', 'feira tecnologica', 'feira tecnológica', 'feira de profissoes', 'feira de profissões', 'salao de exposicoes', 'salão de exposições', 'salao de negocios', 'salão de negócios', 'feira setorial', 'feira b2b', 'feira b2c', 'evento expositivo', 'organizacao expoeventos', 'organização expoeventos', 'feira agro', 'feira de moda', 'feira de turismo', 'feira de imoveis', 'feira de imóveis', 'feira de varejo', 'feira de food service', 'feira de saude', 'feira de saúde', 'feira de educacao', 'feira de educação', 'feira de tecnologia', 'feira gastronomica', 'feira gastronômica', 'organizacao de eventos b2b', 'organização de eventos b2b'],
    'organizadores de congressos': ['organizador de congressos', 'organizadores de congressos', 'congresso', 'congressos', 'convencao', 'convenção', 'convencoes', 'convenções', 'organizacao de congressos', 'organização de congressos', 'organizacao de convencoes', 'organização de convenções', 'promotora de congressos', 'promotora de eventos corporativos', 'pco', 'pcos', 'professional congress organizer', 'pco brasil', 'agencia de eventos corporativos', 'agência de eventos corporativos', 'organizador de simposio', 'organizador de simpósio', 'organizador de seminario', 'organizador de seminário', 'organizador de workshop', 'organizador de workshops', 'organizador de palestras', 'organizador de eventos cientificos', 'organizador de eventos científicos', 'organizador de eventos medicos', 'organizador de eventos médicos', 'congresso medico', 'congresso médico', 'congresso cientifico', 'congresso científico', 'congresso corporativo', 'congresso internacional', 'evento corporativo organizacao', 'evento corporativo organização', 'organizacao de eventos academicos', 'organização de eventos acadêmicos', 'evento hibrido organizacao', 'evento híbrido organização', 'evento online organizacao', 'evento virtual organizacao', 'evento presencial organizacao'],

    // ===== ALIMENTAÇÃO GOURMET FALTANTES =====
    'bistrôs': ['bistro', 'bistrô', 'bistros', 'bistrôs', 'restaurante intimista', 'restaurantes intimistas', 'bistro frances', 'bistrô francês', 'bistro francês', 'bistro italiano', 'bistrô italiano', 'bistro contemporaneo', 'bistrô contemporâneo', 'bistro autoral', 'bistrô autoral', 'bistro gourmet', 'bistrô gourmet', 'bistro premium', 'bistrô premium', 'bistro & cafe', 'bistro & café', 'bistro charmoso', 'bistrô charmoso', 'bistro romantico', 'bistrô romântico', 'bistro do chef', 'bistrô do chef', 'casa bistro', 'casa bistrô', 'cuisine bistro', 'cuisine bistrô', 'bistronomia', 'bistro mediterraneo', 'bistrô mediterrâneo', 'mini bistro', 'cantina bistro', 'cantina bistrô', 'bistro pequeno', 'bistrô pequeno', 'bistro acolhedor', 'bistrô acolhedor', 'bistro com vinho', 'bistrô com vinho', 'wine bar bistro', 'wine bar bistrô', 'bistro carta de vinhos', 'bistrô carta de vinhos', 'bistro a la carte', 'bistrô à la carte'],
    'dark kitchens': ['ghost kitchen', 'dark kitchen', 'cozinha fantasma', 'cloud kitchen', 'ghost kitchen', 'kitchen fantasma', 'virtual kitchen', 'cozinha virtual', 'delivery only', 'restaurante virtual', 'cozinha delivery', 'restaurante delivery only', 'kitchen cloud'],
    'casas de chá': ['casa de cha', 'casa de chá', 'casas de cha', 'casas de chá', 'cha', 'chá', 'tea house', 'tea houses', 'tea room', 'tea rooms', 'tea bar', 'tea time', 'casa do cha', 'casa do chá', 'mundo do cha', 'mundo do chá', 'rei do cha', 'rei do chá', 'salao de cha', 'salão de chá', 'salao de chá', 'cafe e cha', 'café e chá', 'cafeteria e cha', 'cafeteria e chá', 'casa de cha gourmet', 'casa de chá gourmet', 'casa de cha premium', 'casa de chá premium', 'cha da tarde', 'chá da tarde', 'high tea', 'afternoon tea', 'cha ingles', 'chá inglês', 'casa de cha oriental', 'casa de chá oriental', 'cha matcha', 'chá matcha', 'cha verde', 'chá verde', 'cha terapeutico', 'chá terapêutico', 'cha medicinal', 'chá medicinal', 'loja de chas', 'loja de chás', 'empório de cha', 'emporio de cha', 'empório de chá', 'casa de chá autoral'],
    'cafés especiais': ['cafe', 'cafe especial', 'cafe gourmet', 'specialty coffee', 'coffee shop gourmet', 'micro torrefacao', 'micro torrefação', 'cafe artesanal', 'café artesanal', 'specialty coffee shop', 'torrefacao especial', 'torrefação especial'],
    'casas de caldos': ['casa de caldos', 'casas de caldos', 'caldos', 'sopas', 'casa de sopas', 'casa de sopa', 'casa do caldo', 'casa dos caldos', 'mundo dos caldos', 'mundo do caldo', 'rei do caldo', 'rei dos caldos', 'sopao', 'sopão', 'caldinho', 'caldinhos', 'casa do caldinho', 'caldo verde', 'caldo de feijao', 'caldo de feijão', 'caldo de mocoto', 'caldo de mocotó', 'caldo de mandioca', 'caldo de carne', 'caldo de frango', 'sopa de cebola', 'sopa de legumes', 'sopa caseira', 'sopas caseiras', 'sopa light', 'sopa fitness', 'sopa funcional', 'sopa terapeutica', 'sopa terapêutica', 'caldo gourmet', 'caldos gourmet', 'caldo artesanal', 'caldo delivery', 'caldos delivery', 'sopa delivery', 'sopas delivery', 'caldo express', 'casa do caldo express', 'caldoteca', 'soperia', 'soperias', 'casa de sopas e caldos', 'caldoteca premium'],
    'churrerias': ['churreria', 'churrerias', 'churros', 'churros gourmet', 'casa do churros', 'casa dos churros', 'cantinho do churros', 'mundo do churros', 'rei do churros', 'imperio do churros', 'churreria gourmet', 'churreria artesanal', 'churros recheado', 'churros doce', 'churros salgado', 'churros com doce de leite', 'churros com chocolate', 'churros con chocolate', 'churros espanhol', 'churros mexicano', 'churros premium', 'churros tradicional', 'churreria express', 'churreria boutique', 'churros e cafe', 'churros na rua', 'churros na praca', 'fabrica de churros', 'maquina de churros', 'churros delivery', 'churros e cia', 'churros e mais'],
    'milkshakerias': ['milkshakeria', 'milkshakerias', 'milkshake', 'milk shake', 'milk-shake', 'casa do milkshake', 'casa do milk shake', 'mundo do milkshake', 'rei do milkshake', 'imperio do milkshake', 'milkshake gourmet', 'milkshake artesanal', 'milkshake premium', 'milkshake americano', 'milkshake tradicional', 'milkshake delivery', 'shakes e milkshakes', 'shakes gourmet', 'milkshake e sorvete', 'milkshake e brigadeiro', 'milkshake e cookies', 'milkshake e ovomaltine', 'milkshake de frutas', 'milkshake e cafe', 'milkshake bar', 'milkshakeria gourmet', 'milkshake express', 'milkshake e burguer', 'milkshake e hamburguer', 'cantinho do milkshake', 'cafe e milkshake', 'sorvete e milkshake'],
    'bruncherias': ['bruncheria', 'bruncherias', 'brunch', 'brunchs', 'casa do brunch', 'mundo do brunch', 'cantinho do brunch', 'cafe e brunch', 'cafeteria brunch', 'brunch gourmet', 'brunch saudavel', 'brunch artesanal', 'brunch buffet', 'brunch dominical', 'brunch de fim de semana', 'brunch executivo', 'brunch corporativo', 'brunch tematico', 'brunch e cafe', 'brunch e bistro', 'bistro brunch', 'cafe brunch', 'cafe da manha brunch', 'cafe da manha gourmet', 'casa de cafe da manha', 'all day brunch', 'brunch boutique', 'brunch premium', 'brunch frances', 'brunch americano', 'brunch ingles', 'brunch e cha'],
    'bombonieres finas': ['bomboniere', 'bombonieres', 'bomboniere fina', 'bombonieres finas', 'bombons finos', 'bombons gourmet', 'bombons artesanais', 'bombons recheados', 'bombons trufados', 'chocolates finos', 'chocolates gourmet', 'chocolates premium', 'chocolates artesanais', 'casa de bombons', 'casa do bombom', 'casa do chocolate fino', 'casa dos chocolates', 'loja de chocolates finos', 'loja de bombons finos', 'fabrica de bombons finos', 'fábrica de bombons finos', 'fabrica de chocolates finos', 'fábrica de chocolates finos', 'chocolataria fina', 'chocolataria gourmet', 'chocolataria artesanal', 'chocolataria premium', 'trufas finas', 'casa das trufas', 'trufas gourmet', 'trufas artesanais', 'doces finos', 'doceria fina', 'docerias finas', 'doces gourmet', 'casa de doces finos', 'doceria de chocolates', 'casa do brigadeiro gourmet', 'brigadeiros gourmet', 'casa de docinhos finos', 'docinhos finos', 'cacau show', 'kopenhagen', 'brasil cacau', 'lugano chocolates', 'casa do bombom premium', 'caixa de bombons gourmet', 'presente bombom premium'],
    'restaurantes de alta gastronomia': ['alta gastronomia', 'fine dining', 'gastronomia', 'restaurante de alta gastronomia', 'restaurantes de alta gastronomia', 'restaurante gourmet', 'restaurantes gourmet', 'restaurante premium', 'restaurantes premium', 'restaurante autoral', 'restaurantes autorais', 'cozinha autoral', 'cuisine autoral', 'cozinha de autor', 'restaurante michelin', 'estrela michelin', 'guia michelin', 'restaurante guia michelin', 'haute cuisine', 'gastronomia contemporanea', 'gastronomia contemporânea', 'cozinha contemporanea', 'cozinha contemporânea', 'restaurante contemporaneo', 'restaurante contemporâneo', 'tasting menu', 'menu degustacao', 'menu degustação', 'menu degustacao gourmet', 'restaurante chef', 'restaurante do chef', 'casa do chef', 'cuisine signature', 'restaurante signature', 'restaurante experiencia', 'restaurante experiência', 'experiencia gastronomica', 'experiência gastronômica', 'fine dining brasileiro', 'fine dining premium', 'casa de gastronomia premium', 'cozinha molecular', 'restaurante molecular', 'gastronomia molecular', 'restaurante de tasting', 'restaurante chef estrelado', 'restaurante de luxo'],
    'restaurantes mediterrâneos': ['restaurante mediterraneo', 'comida mediterranea', 'mediterraneo restaurante', 'comida grega italiana', 'cozinha mediterranea', 'cozinha mediterranea restaurante', 'culinaria mediterranea'],
    'restaurantes de comida libanesa': ['comida libanesa', 'restaurante libanes', 'culinaria arabe', 'libanes restaurante', 'culinaria libanesa', 'esfiha e quibe', 'cozinha libanesa', 'quibe e esfiha restaurante'],
    'restaurantes de comida turca': ['comida turca', 'restaurante turco', 'restaurantes turcos', 'culinaria turca', 'culinária turca', 'cozinha turca', 'gastronomia turca', 'kebab', 'kebabs', 'casa do kebab', 'doner kebab', 'döner kebab', 'doner', 'iskender kebab', 'iskender', 'shish kebab', 'adana kebab', 'urfa kebab', 'casa turca', 'cantina turca', 'restaurante turquia', 'restaurante istambul', 'casa otomana', 'cuisine otomana', 'pão pita turco', 'pao pita turco', 'lahmacun', 'pide', 'pide turca', 'borek', 'börek', 'casa do borek', 'manti', 'comida do oriente medio turca', 'comida do oriente médio turca', 'baklava', 'casa do baklava', 'casa de baklava', 'cay turco', 'çay turco', 'turkish food', 'turkish restaurant', 'turkish kitchen', 'casa de comida turca', 'restaurante turco gourmet', 'restaurante turco premium', 'restaurante turco delivery', 'cozinha do leste mediterraneo turca', 'cozinha do leste mediterrâneo turca'],
    'restaurantes de comida grega': ['comida grega', 'restaurante grego', 'restaurantes gregos', 'culinaria grega', 'culinária grega', 'cozinha grega', 'gastronomia grega', 'gyros', 'gyro', 'casa do gyros', 'souvlaki', 'casa do souvlaki', 'tzatziki', 'taverna grega', 'taverna', 'tavernas gregas', 'restaurante mediterraneo grego', 'restaurante mediterrâneo grego', 'casa grega', 'cantina grega', 'restaurante atenas', 'restaurante atenas grego', 'restaurante santorini', 'mykonos restaurante', 'mediterraneo grego', 'mediterrâneo grego', 'salada grega', 'casa da salada grega', 'casa do queijo feta', 'queijo feta restaurante', 'moussaka', 'casa da moussaka', 'spanakopita', 'pita grega', 'pão pita grego', 'pao pita grego', 'baklava grego', 'meze grego', 'mezze grego', 'casa de meze', 'restaurante grego gourmet', 'restaurante grego premium', 'restaurante grego delivery', 'greek food', 'greek restaurant', 'greek kitchen', 'cozinha helenica', 'cozinha helênica'],
    'restaurantes de comida vietnamita': ['comida vietnamita', 'restaurante vietnamita', 'restaurantes vietnamitas', 'culinaria vietnamita', 'culinária vietnamita', 'cozinha vietnamita', 'gastronomia vietnamita', 'pho', 'phở', 'sopa pho', 'casa do pho', 'casa do phở', 'banh mi', 'bánh mì', 'casa do banh mi', 'banh mi sandwich', 'goi cuon', 'gỏi cuốn', 'rolinho vietnamita', 'rolinhos vietnamitas', 'rolinho de papel de arroz', 'spring roll vietnamita', 'spring rolls vietnamitas', 'bun cha', 'bún chả', 'casa do bun cha', 'com tam', 'cơm tấm', 'casa vietnamita', 'cantina vietnamita', 'restaurante saigon', 'restaurante hanoi', 'restaurante vietna', 'restaurante vietnã', 'noodle vietnamita', 'noodles vietnamitas', 'casa do noodle vietnamita', 'restaurante vietnamita gourmet', 'restaurante vietnamita premium', 'restaurante vietnamita delivery', 'vietnamese food', 'vietnamese restaurant', 'vietnamese kitchen', 'cozinha do sudeste asiatico vietnamita', 'cozinha do sudeste asiático vietnamita', 'restaurante asiatico vietnamita'],
    'restaurantes farm to table': ['farm to table', 'farm-to-table', 'fazenda a mesa', 'fazenda à mesa', 'da fazenda a mesa', 'da fazenda à mesa', 'da horta a mesa', 'da horta à mesa', 'organico', 'orgânico', 'restaurante organico', 'restaurante orgânico', 'restaurantes organicos', 'restaurantes orgânicos', 'restaurante sustentavel', 'restaurante sustentável', 'restaurantes sustentaveis', 'restaurantes sustentáveis', 'cozinha sustentavel', 'cozinha sustentável', 'gastronomia sustentavel', 'gastronomia sustentável', 'restaurante natural farm', 'restaurante de comida natural', 'comida da fazenda', 'restaurante slow food', 'slow food', 'cozinha slow food', 'cuisine slow food', 'restaurante de produtor', 'cuisine de produtor', 'producao propria restaurante', 'produção própria restaurante', 'horta propria restaurante', 'horta própria restaurante', 'restaurante com horta', 'restaurante autoral organico', 'restaurante autoral orgânico', 'restaurante consciente', 'gastronomia consciente', 'cozinha de raiz', 'restaurante regional autoral', 'restaurante de cooperativa', 'restaurante zero residuo', 'restaurante zero resíduo', 'cozinha zero waste'],
    'empórios de azeite': ['emporio de azeite', 'empório de azeite', 'azeite', 'azeite importado', 'casa do azeite', 'mundo do azeite', 'rei do azeite', 'império do azeite', 'azeite premium', 'azeite extra virgem', 'azeite gourmet', 'casa do azeite extra virgem', 'azeite português', 'azeite portugues', 'azeite italiano', 'azeite espanhol', 'azeite grego', 'azeite chileno', 'azeite argentino', 'casa de azeites importados', 'loja de azeites', 'azeite e vinagres', 'azeites finos', 'azeites premium importado', 'azeite com ervas', 'casa de produtos mediterrâneos', 'casa de produtos mediterraneos', 'mercearia mediterrânea', 'casa de iguarias mediterrâneas', 'casa de azeite e vinagres', 'casa do produtor azeite', 'casa do azeitero', 'oliveiral', 'azeite extravirgem premium', 'azeite extra virgem premium', 'casa de delicatessen azeite'],
    'lojas de especiarias': ['especiarias', 'temperos', 'condimentos importados', 'casa de especiarias', 'mundo das especiarias', 'rei das especiarias', 'império das especiarias', 'casa dos temperos', 'mundo dos temperos', 'casa do tempero', 'casa do tempero gourmet', 'temperos gourmet', 'temperos importados', 'temperos premium', 'especiarias indianas', 'especiarias árabes', 'especiarias arabes', 'especiarias asiáticas', 'especiarias asiaticas', 'especiarias mediterrâneas', 'especiarias mediterraneas', 'especiarias raras', 'casa do açafrão', 'casa do acafrao', 'açafrão importado', 'pimentas', 'casa das pimentas', 'mundo das pimentas', 'casa da páprica', 'casa do curry', 'curry indiano loja', 'casa do tahine', 'tahine loja', 'condimentos exóticos', 'condimentos exoticos', 'mercearia árabe', 'mercearia arabe', 'mercearia indiana', 'casa dos condimentos finos'],
    'lojas de chás importados': ['chas importados', 'chás importados', 'loja de cha', 'loja de chá', 'tea shop', 'casa de chas', 'casa de chás', 'tea house loja', 'infusoes', 'infusões', 'casa do chá', 'casa do cha', 'mundo do chá', 'rei do chá', 'império do chá', 'tea store', 'casa do tea', 'tea boutique', 'chá premium', 'cha premium', 'chá importado premium', 'chás orgânicos', 'chas organicos', 'chá orgânico', 'chá verde', 'chá branco', 'chá preto', 'chá vermelho', 'chá oolong', 'chá matcha', 'matcha loja', 'casa do matcha', 'casa de ervas e chás', 'casa de ervas medicinais', 'ervas medicinais loja', 'chás funcionais', 'chas funcionais', 'chás detox', 'chas detox', 'chás emagrecedores', 'casa do chá importado'],
    'lojas de chocolates belgas': ['chocolates', 'chocolates belgas', 'chocolates importados', 'chocolate premium', 'chocolatier premium', 'loja de chocolates finos', 'chocolate artesanal premium', 'chocolatier fino', 'chocolate gourmet loja'],
    'importadoras de vinhos': ['importadora', 'importadora de vinhos', 'vinhos importados', 'wine importer', 'vinhos importados loja', 'wine shop importados', 'adega de importados', 'importacao de vinhos', 'adega de vinhos importados'],
    'fábricas de cerveja artesanal': ['cerveja artesanal', 'cervejas artesanais', 'microcervejaria', 'microcervejarias', 'brewpub', 'brewpubs', 'cervejaria artesanal', 'cervejarias artesanais', 'cervejaria craft', 'craft beer', 'craft brewery', 'fabrica de cerveja artesanal', 'fábrica de cerveja artesanal', 'fabricas de cerveja artesanal', 'fábricas de cerveja artesanal', 'producao de cerveja artesanal', 'produção de cerveja artesanal', 'cerveja craft', 'cerveja independente', 'cervejaria independente', 'pilsen artesanal', 'ipa artesanal', 'india pale ale artesanal', 'apa cervejaria artesanal', 'lager artesanal', 'stout artesanal', 'porter artesanal', 'wheat beer artesanal', 'weiss artesanal', 'witbier artesanal', 'sour artesanal', 'cerveja puro malte', 'cervejaria puro malte', 'cervejaria local', 'cervejaria de bairro', 'cervejaria com taproom', 'taproom cervejaria', 'taproom artesanal', 'sala de degustacao cerveja', 'sala de degustação cerveja', 'casa de cerveja artesanal', 'cervejaria boutique', 'cerveja artesanal premium', 'cervejaria artesanal premium', 'cervejaria de barril', 'fabrica de chopp artesanal', 'fábrica de chopp artesanal'],
    'fábricas de gelo': ['fabrica de gelo', 'fábrica de gelo', 'fabricas de gelo', 'fábricas de gelo', 'gelo', 'gelo industrial', 'gelo em escama', 'gelo em escamas', 'gelo em cubos', 'gelo em cubo', 'gelo em barra', 'gelo em barras', 'gelo em saco', 'gelo em sacos', 'gelo a granel', 'gelo à granel', 'gelo seco', 'gelo seco industrial', 'co2 solido', 'co2 sólido', 'producao de gelo', 'produção de gelo', 'producao de gelo industrial', 'produção de gelo industrial', 'distribuidora de gelo', 'distribuidoras de gelo', 'fornecedor de gelo', 'fornecedores de gelo', 'gelo para drinks', 'gelo para bar', 'gelo para restaurante', 'gelo potavel', 'gelo potável', 'gelo cristalino', 'gelo limpo', 'gelo de agua mineral', 'gelo de água mineral', 'gelo para pesca', 'gelo para conservacao', 'gelo para conservação', 'gelo para frigorifico', 'gelo para frigorífico', 'fabricacao de gelo', 'fabricação de gelo', 'gelo refrigeracao', 'gelo refrigeração', 'gelo flake', 'gelo nugget'],
    'fábricas de pão de queijo': ['fabrica de pao de queijo', 'pao de queijo', 'pao de queijo industrial', 'pão de queijo industrial', 'fabrica de pao de queijo mineiro', 'pao de queijo artesanal fabrica', 'pao de queijo congelado fabrica'],
    'fábricas de polpas': ['fabrica de polpas', 'fábrica de polpas', 'fabricas de polpas', 'fábricas de polpas', 'polpa de fruta', 'polpas de fruta', 'polpas de frutas', 'polpa de frutas', 'polpa congelada', 'polpas congeladas', 'polpa natural', 'polpas naturais', 'polpa artesanal', 'polpas artesanais', 'industria de polpas', 'indústria de polpas', 'producao de polpas', 'produção de polpas', 'beneficiamento de frutas', 'fabrica de polpa de acai', 'fábrica de polpa de açaí', 'polpa de acai', 'polpa de açaí', 'polpa de manga', 'polpa de cupuacu', 'polpa de cupuaçu', 'polpa de maracuja', 'polpa de maracujá', 'polpa de morango', 'polpa de cajá', 'polpa de cacau', 'polpa de goiaba', 'polpa de tamarindo', 'polpa de abacaxi', 'polpa de uva', 'polpa de coco', 'distribuidora de polpa', 'distribuidoras de polpa', 'fornecedor de polpa de fruta', 'industria alimenticia polpas', 'indústria alimentícia polpas', 'fabrica de suco e polpa', 'fábrica de suco e polpa', 'embalagem de polpa', 'polpa para suco', 'polpa para sorvete', 'polpas industriais', 'polpa para food service'],
    'fábricas de salgados congelados': ['fabrica de salgados', 'fábrica de salgados', 'fabricas de salgados', 'fábricas de salgados', 'salgados congelados', 'salgados', 'salgadinhos', 'fabrica de salgados congelados', 'fábrica de salgados congelados', 'fabricas de salgados congelados', 'fábricas de salgados congelados', 'industria de salgados', 'indústria de salgados', 'producao de salgados', 'produção de salgados', 'producao de salgados congelados', 'produção de salgados congelados', 'producao de salgadinhos', 'produção de salgadinhos', 'salgados para festa', 'salgadinhos para festa', 'salgados para revenda', 'salgados atacado', 'salgados no atacado', 'salgados em atacado', 'salgados para buffet', 'fabrica de coxinha', 'fábrica de coxinha', 'fabrica de risoles', 'fábrica de risoles', 'fabrica de quibe', 'fábrica de quibe', 'fabrica de empada', 'fábrica de empada', 'fabrica de pao de queijo', 'fábrica de pão de queijo', 'fabrica de esfiha', 'fábrica de esfiha', 'fabrica de bolinha de queijo', 'fornecedor de salgados', 'fornecedores de salgados', 'distribuidora de salgados congelados', 'distribuidor de salgados congelados', 'salgados pre fritos', 'salgados pré-fritos', 'salgados crus congelados', 'salgados assados congelados', 'salgados gourmet congelados'],
    'fábricas de tortas': ['fabrica de tortas', 'fábrica de tortas', 'fabricas de tortas', 'fábricas de tortas', 'tortas', 'bolos', 'industria de tortas', 'indústria de tortas', 'producao de tortas', 'produção de tortas', 'producao de bolos', 'produção de bolos', 'fabrica de bolos', 'fábrica de bolos', 'fabrica de bolo', 'fábrica de bolo', 'fabrica de bolos artesanais', 'fábrica de bolos artesanais', 'fabrica de tortas congeladas', 'fábrica de tortas congeladas', 'fabrica de tortas geladas', 'fábrica de tortas geladas', 'fabrica de doces e tortas', 'fábrica de doces e tortas', 'fabrica de tortas e bolos', 'fábrica de tortas e bolos', 'fabrica de bolos confeitados', 'fábrica de bolos confeitados', 'fabrica de bolos para festa', 'fábrica de bolos para festa', 'fornecedor de tortas', 'fornecedores de tortas', 'fornecedor de bolos', 'fornecedores de bolos', 'distribuidora de tortas', 'distribuidor de tortas', 'distribuidora de bolos', 'distribuidor de bolos', 'tortas atacado', 'bolos atacado', 'tortas para revenda', 'bolos para revenda', 'tortas para buffet', 'bolos para buffet', 'tortas para festa', 'bolos para festa', 'producao confeitaria industrial', 'produção confeitaria industrial'],
    'pubs': ['pub', 'pubs', 'bar', 'cervejaria', 'cervejarias', 'irish pub', 'pub irlandes', 'pub irlandês', 'pub ingles', 'pub inglês', 'english pub', 'british pub', 'pub britanico', 'pub britânico', 'pub temático', 'pub tematico', 'pub gourmet', 'pub premium', 'pub craft beer', 'craft beer pub', 'pub com chopp artesanal', 'pub artesanal', 'pub musical', 'pub com musica ao vivo', 'pub com música ao vivo', 'pub rock', 'pub rockabilly', 'pub punk', 'pub jazz', 'sports pub', 'pub de esportes', 'pub esportivo', 'cervejaria com pub', 'pub e cervejaria', 'casa de cerveja', 'casa de cervejas', 'casa de chopp', 'choperia pub', 'pub e petiscos', 'gastropub', 'gastro pub', 'gastropubs', 'pub gastronomico', 'pub gastronômico', 'pub com cardapio', 'pub com cardápio', 'pub night', 'pub night life', 'cervejaria pub', 'pub com taproom'],

    // ===== MODA FALTANTES =====
    'ateliês de noiva': ['atelie de noiva', 'ateliê de noiva', 'atelies de noiva', 'ateliês de noiva', 'vestido de noiva', 'vestidos de noiva', 'noiva', 'noivas', 'casa da noiva', 'casa de noiva', 'mundo da noiva', 'imperio da noiva', 'império da noiva', 'rei da noiva', 'loja de vestido de noiva', 'lojas de vestido de noiva', 'loja para noivas', 'butique de noivas', 'boutique de noivas', 'boutique nupcial', 'loja nupcial', 'casa nupcial', 'butique nupcial', 'aluguel de vestido de noiva', 'locacao de vestido de noiva', 'locação de vestido de noiva', 'aluguel para noiva', 'vestido sob medida noiva', 'vestido de noiva sob medida', 'estilista para noivas', 'estilista de noivas', 'costureira de noivas', 'modista de noivas', 'wedding dress shop', 'bridal shop', 'bridal store', 'bridal boutique', 'cabelo e maquiagem para noiva', 'maquiadora de noiva', 'penteado para noiva', 'cabelo para noiva', 'preparacao para noiva', 'preparação para noiva', 'spa para noiva', 'pacote noiva', 'pacote para noivas', 'casa do enxoval da noiva', 'enxoval da noiva', 'lingerie de noiva'],
    'ateliês de alta costura': ['alta costura', 'haute couture', 'sob medida', 'atelie exclusivo', 'ateliê exclusivo', 'moda exclusiva', 'costura fina', 'roupa sob medida', 'vestido sob medida', 'moda exclusiva atelie', 'atelie de luxo'],
    'lojas de moda fitness premium': ['moda fitness', 'roupa fitness', 'sportswear', 'casa da moda fitness', 'mundo fitness moda', 'rei da moda fitness', 'império da moda fitness', 'loja de moda fitness', 'fitness wear', 'sport wear', 'casa do sportwear', 'roupas fitness premium', 'moda fitness premium', 'moda fitness feminina', 'moda fitness masculina', 'casa da legging', 'leggings premium', 'top fitness loja', 'short fitness loja', 'conjunto fitness', 'casa do conjunto fitness', 'roupa de academia', 'roupa de academia loja', 'roupa para academia premium', 'roupa para corrida', 'roupa para crossfit', 'casa do crossfit moda', 'roupa para yoga', 'casa da moda yoga', 'moda esportiva premium', 'casa da moda esportiva', 'tênis fitness loja', 'tenis fitness loja', 'lupo fitness', 'casa do esporte moda', 'roupa de musculação', 'roupa de musculacao', 'underwear fitness', 'moda fitness boutique'],
    'lojas de moda streetwear': ['streetwear', 'moda urbana', 'street fashion', 'casa do streetwear', 'mundo streetwear', 'rei do streetwear', 'império do streetwear', 'loja streetwear', 'casa de streetwear', 'street wear', 'urban fashion', 'urban wear', 'casa urban wear', 'moda urbana premium', 'moda street premium', 'streetwear premium', 'streetwear boutique', 'sneakers loja', 'casa dos sneakers', 'casa do sneaker', 'sneaker shop', 'tênis streetwear', 'tenis streetwear', 'moletons streetwear', 'casa do moletom', 'moletom premium', 'camisetas streetwear', 'casa da camiseta street', 'oversized loja', 'oversized fashion', 'moda oversize', 'moda oversized', 'roupa hip hop', 'casa do hip hop moda', 'moda skate', 'casa do skate moda', 'moda surf', 'casa do surf moda', 'moda de rua', 'urban culture loja'],
    // ===== SERVIÇOS PROFISSIONAIS FALTANTES =====
    'empresas de telemarketing': ['telemarketing', 'call center', 'contact center', 'empresa de telemarketing', 'empresa de call center', 'empresa de contact center', 'serviços de telemarketing', 'servicos de telemarketing', 'serviços de call center', 'servicos de call center', 'telemarketing ativo', 'telemarketing receptivo', 'sac terceirizado', 'serviço de atendimento ao cliente', 'sac', 'central de atendimento', 'central de relacionamento', 'crm contact center', 'omnichannel', 'omnichannel atendimento', 'atendimento omnichannel', 'atendimento multicanal', 'cobrança terceirizada', 'cobranca terceirizada', 'recuperação de crédito', 'recuperacao de credito', 'cobrança call center', 'cobranca call center', 'televendas', 'tele vendas', 'pré vendas terceirizada', 'pre vendas terceirizada', 'sdr terceirizado', 'qualificação de leads', 'qualificacao de leads', 'agendamento terceirizado', 'central de vendas', 'pesquisa por telefone', 'pesquisa de satisfação telefone', 'help desk telefônico', 'help desk telefonico', 'help desk terceirizado', 'mesa de serviço terceirizada', 'bpo de atendimento', 'bpo call center'],
    'empresas de representação comercial': ['representacao comercial', 'representante comercial', 'rep comercial', 'representante de vendas', 'rep de vendas', 'representacao de produtos', 'representante de marcas', 'representacao de fabricas', 'rep comercial empresa'],
    'empresas de pesquisa de mercado': ['pesquisa', 'pesquisa de mercado', 'instituto de pesquisa', 'market research', 'analise de mercado', 'análise de mercado', 'inteligencia de mercado', 'inteligência de mercado', 'pesquisa e inteligencia', 'dados de mercado empresa', 'analytics de mercado'],
    'empresas de compliance': ['compliance', 'conformidade', 'governanca', 'governança', 'consultoria em compliance', 'consultoria em conformidade', 'compliance corporativo', 'compliance empresarial', 'programa de compliance', 'programas de compliance', 'compliance trabalhista', 'compliance fiscal', 'compliance tributário', 'compliance tributario', 'compliance regulatório', 'compliance regulatorio', 'compliance financeiro', 'compliance ambiental', 'compliance anticorrupção', 'compliance anticorrupcao', 'lei anticorrupção', 'lei anticorrupcao', 'lei 12846', 'governança corporativa', 'governanca corporativa', 'gestão de riscos', 'gestao de riscos', 'risco corporativo', 'risk management', 'consultoria de riscos', 'auditoria interna', 'auditoria de compliance', 'controles internos', 'coso', 'política de compliance', 'politica de compliance', 'manual de compliance', 'código de conduta', 'codigo de conduta', 'lgpd compliance', 'compliance lgpd', 'dpo terceirizado', 'data protection officer', 'esg compliance', 'esg consultoria', 'sustentabilidade compliance', 'integridade corporativa'],
    'empresas de assessoria de imprensa': ['assessoria de imprensa', 'relacoes publicas', 'relações públicas', 'comunicacao', 'comunicação', 'agência de assessoria de imprensa', 'agencia de assessoria de imprensa', 'consultoria de assessoria de imprensa', 'assessoria de comunicação', 'assessoria de comunicacao', 'agência de comunicação', 'agencia de comunicacao', 'agência de relações públicas', 'agencia de relacoes publicas', 'rp', 'pr agency', 'press relations', 'media relations', 'relações com a mídia', 'relacoes com a midia', 'gestão de imagem', 'gestao de imagem', 'gestão de marca', 'gestao de marca', 'gestão de crise', 'gestao de crise', 'comunicação de crise', 'comunicacao de crise', 'comunicação corporativa', 'comunicacao corporativa', 'comunicação interna', 'comunicacao interna', 'comunicação institucional', 'comunicacao institucional', 'media training', 'media-training', 'release', 'press release', 'distribuição de releases', 'monitoramento de mídia', 'monitoramento de midia', 'clipping', 'clipping de notícias', 'clipping de noticias', 'comunicação digital', 'comunicacao digital', 'social media corporativo', 'consultoria de marca empresa', 'branding e comunicação'],
    // ===== VET FALTANTES =====
    'clínicas veterinárias de grandes animais': ['veterinario de grandes animais', 'veterinario rural', 'veterinaria equina', 'veterinario equino', 'veterinário equino', 'veterinario bovino', 'vet rural', 'clinica vet rural', 'vet bovino', 'clinica equina', 'veterinario de cavalos'],
    'farmácias veterinárias': ['farmacia veterinaria', 'produtos veterinarios', 'medicamento animal', 'agro vet farmacia', 'loja vet medicamentos', 'produtos vet farmacia', 'produtos vet loja', 'farmacia vet', 'loja vet produtos'],
    'hospitais veterinários': ['hospital veterinario', 'emergencia animal', 'uti animal', 'pronto socorro animal', 'emergencia veterinaria', 'emergência veterinária', 'hospital vet', 'internacao animal', 'hospital de animais', 'clinica animal emergencia', 'pronto socorro vet'],
    'laboratórios veterinários': ['laboratorio', 'laboratorio veterinario', 'exames veterinarios', 'lab vet', 'diagnostico veterinario', 'diagnóstico veterinário', 'patologia veterinaria', 'laboratorio de analises veterinarias', 'diagnostico animal lab'],

    // ===== SEGURANÇA FALTANTES =====
    'empresas de segurança eletrônica': ['seguranca eletronica', 'segurança eletrônica', 'alarme', 'alarmes', 'cerca eletrica', 'cerca elétrica', 'empresa de segurança eletrônica', 'empresa de seguranca eletronica', 'instalação de alarmes', 'instalacao de alarmes', 'sistemas de alarme', 'sistemas de alarmes', 'central de alarme', 'central de alarmes', 'alarme monitorado', 'alarme com monitoramento', 'cerca elétrica residencial', 'cerca eletrica residencial', 'cerca elétrica industrial', 'cerca elétrica condominial', 'cerca elétrica empresa', 'cftv', 'cftv corporativo', 'cftv residencial', 'cftv comercial', 'câmeras de segurança', 'cameras de seguranca', 'câmeras ip empresa', 'cameras ip empresa', 'monitoramento por câmeras', 'monitoramento por cameras', 'sensores de presença', 'sensores de presenca', 'sensores de movimento', 'controle de acesso eletrônico', 'controle de acesso eletronico', 'biometria empresa', 'porteiro eletrônico empresa', 'portaria virtual segurança', 'portaria virtual seguranca', 'segurança patrimonial eletrônica', 'monitoramento 24h segurança', 'monitoramento 24 horas segurança', 'centrais de monitoramento eletrônico', 'segurança eletrônica condomínio', 'segurança eletrônica industrial'],
    'empresas de vigilância': ['vigilancia', 'vigilância', 'vigiar', 'seguranca patrimonial', 'segurança patrimonial', 'empresa de vigilância', 'empresa de vigilancia', 'vigilância armada', 'vigilancia armada', 'vigilância desarmada', 'vigilancia desarmada', 'vigilante armado', 'vigilante desarmado', 'agente de vigilância', 'agente de vigilancia', 'serviço de vigilância', 'servico de vigilancia', 'vigilância 24 horas', 'vigilancia 24 horas', 'vigilância 24h', 'vigilancia 24h', 'vigilância patrimonial', 'vigilancia patrimonial', 'vigilância industrial', 'vigilancia industrial', 'vigilância bancária', 'vigilancia bancaria', 'vigilância hospitalar', 'vigilancia hospitalar', 'vigilância escolar', 'vigilancia escolar', 'vigilância em condomínios', 'vigilancia em condominios', 'vigilância privada', 'vigilancia privada', 'vigilância corporativa', 'vigilancia corporativa', 'vigilância orgânica', 'vigilancia organica', 'transporte de valores vigilância', 'escolta armada vigilância', 'rondas armadas', 'ronda motorizada', 'rondas em condomínios', 'ronda eletrônica', 'ronda eletronica', 'controle de portaria vigilância', 'plantão de vigilância', 'plantao de vigilancia'],
    'empresas de blindagem automotiva': ['blindagem automotiva', 'blindagem veicular', 'carro blindado', 'carros blindados', 'veiculo blindado', 'veículo blindado', 'blindagem de carros', 'blindagem de veiculos', 'blindagem de veículos', 'empresa de blindagem', 'empresas de blindagem', 'blindagem nivel 3', 'blindagem nivel 3a', 'blindagem nivel iiia', 'blindagem nivel iii', 'blindagem nível iii', 'blindagem balistica', 'blindagem balística', 'blindagem residencial veicular', 'blindagem premium automotiva', 'blindagem para suv', 'blindagem para sedans', 'blindagem para utilitarios', 'blindagem para utilitários', 'blindagem para vans', 'blindagem para caminhonetes', 'blindagem para picape', 'desblindagem', 'manutencao de blindagem', 'manutenção de blindagem', 'reparo de blindagem', 'autorizada exercito blindagem', 'autorizada exército blindagem', 'blindagem com aceite do exercito', 'blindagem com aceite do exército', 'blindagem leve', 'blindagem composta', 'blindagem em aco', 'blindagem em aço', 'blindagem em fibra', 'instalacao de blindagem automotiva', 'instalação de blindagem automotiva', 'projeto de blindagem automotiva', 'centro de blindagem'],

    // ===== LABS FALTANTES =====
    'laboratórios de análises clínicas': ['laboratorio de analises', 'laboratório de análises', 'laboratorios de analises', 'laboratórios de análises', 'analises clinicas', 'análises clínicas', 'exames', 'exames laboratoriais', 'laboratorio clinico', 'laboratório clínico', 'laboratorios clinicos', 'laboratórios clínicos', 'laboratorio de exames', 'laboratório de exames', 'laboratorios de exames', 'laboratórios de exames', 'laboratorio de patologia', 'laboratório de patologia', 'patologia clinica', 'patologia clínica', 'exame de sangue', 'coleta de sangue', 'posto de coleta', 'postos de coleta', 'unidade de coleta', 'unidades de coleta', 'centro diagnostico', 'centro diagnóstico', 'centros diagnosticos', 'centros diagnósticos', 'medicina diagnostica', 'medicina diagnóstica', 'laboratorio diagnostico', 'laboratório diagnóstico', 'laboratorio de hematologia', 'laboratório de hematologia', 'laboratorio de bioquimica', 'laboratório de bioquímica', 'laboratorio de microbiologia', 'laboratório de microbiologia', 'laboratorio de imunologia', 'laboratório de imunologia', 'laboratorio de hormonios', 'laboratório de hormônios', 'laboratorio de toxicologia', 'laboratório de toxicologia', 'laboratorio de genetica', 'laboratório de genética', 'laboratorio de anatomia patologica', 'laboratório de anatomia patológica', 'sabin', 'fleury', 'dasa', 'hermes pardini', 'a+ medicina diagnostica', 'sergio franco medicina', 'sérgio franco medicina', 'lavoisier laboratorio', 'lavoisier laboratório'],
    'laboratórios de manipulação': ['laboratorio de manipulacao', 'manipulacao farmaceutica', 'farmacia de manipulacao lab', 'lab de manipulacao', 'manipulacao magistral', 'manipulacao de medicamentos', 'farmacia magistral lab'],

    // ===== CENTRAL CEASA =====
    'central de abastecimento (ceasa)': ['ceasa', 'central de abastecimento', 'hortifruti atacado'],

    // ===== CATEGORIAS COMPLEMENTARES =====
    'choperias': ['choperia', 'choperias', 'chopp', 'chope', 'bar de chopp', 'bar de chope', 'casa de chopp', 'casa de chope', 'casa do chopp', 'casa do chope', 'choperia premium', 'choperia gourmet', 'choperia artesanal', 'choperia craft', 'craft beer choperia', 'choperia com chopp artesanal', 'choperia de cervejaria', 'choperia cervejaria', 'cervejaria choperia', 'choperia e petiscos', 'choperia restaurante', 'restaurante e choperia', 'choperia rodizio', 'choperia rodízio', 'rodizio de chopp', 'rodízio de chopp', 'happy hour choperia', 'choperia happy hour', 'choperia dose dupla', 'choperia premium artesanal', 'tap house', 'taproom choperia', 'choperia taproom', 'choperia delivery', 'chopp delivery', 'chope delivery', 'choperia familiar', 'choperia executiva', 'choperia tradicional', 'choperia gauchao', 'choperia gauchão', 'casa do chopp gelado', 'chopp gelado bar', 'mundo do chopp', 'imperio do chopp', 'império do chopp', 'rei do chopp', 'casa do chopp artesanal', 'cervejaria com chopp gelado', 'choperia com vista'],
    'distribuidoras de frios': ['distribuidora de frios', 'frios e embutidos', 'frios atacado', 'atacadista de frios', 'frios e embutidos distribuidor', 'atacado de frios e embutidos', 'distribuidora de presunto e queijo', 'distribuidor de frios para restaurante', 'distribuidores de frios', 'distribuidoras de frios'],
    'distribuidoras de laticínios': ['distribuidora de laticinios', 'laticinios atacado', 'atacadista de laticinios', 'distribuidora de laticínios', 'distribuidor de laticinios', 'distribuidores de laticinios', 'distribuidoras de laticinios'],
    'distribuidoras de pescados': ['distribuidora de pescados', 'pescado atacado', 'frutos do mar atacado', 'peixe atacado', 'atacadista de pescados', 'distribuidor de peixe fresco', 'frutos do mar distribuidor', 'distribuidor de camarao', 'distribuidor de pescados', 'distribuidores de pescados', 'distribuidoras de pescados'],
    'distribuidoras de chocolates': ['distribuidora de chocolates', 'distribuidoras de chocolates', 'distribuidor de chocolates', 'distribuidores de chocolates', 'chocolates atacado', 'chocolate atacado', 'atacadista de chocolates', 'atacado de chocolates', 'fornecedor de chocolates', 'fornecedora de chocolates', 'comercio atacadista de chocolates', 'comércio atacadista de chocolates', 'distribuidora de chocolate em barra atacado', 'distribuidora de bombons atacado', 'distribuidora de chocolate belga atacado', 'distribuidora de chocolate suico atacado', 'distribuidora de chocolate suíço atacado', 'distribuidora de chocolate gourmet', 'distribuidora de chocolates importados', 'distribuidora de chocolate para confeitaria', 'distribuidora de chocolate para padaria', 'distribuidora de chocolate para sorveteria', 'distribuidora de cacau atacado', 'distribuidora de cobertura de chocolate', 'distribuidora de chocolate ao leite atacado', 'distribuidora de chocolate amargo atacado', 'distribuidora de chocolate diet atacado', 'distribuidora de pascoa chocolates', 'distribuidora de páscoa chocolates', 'distribuidora de ovos de pascoa atacado', 'distribuidora de ovos de páscoa atacado', 'distribuidora de chocolate para festas', 'distribuidora de bombons finos', 'distribuidora de chocolate em po atacado', 'distribuidora de chocolate em pó atacado', 'distribuidora de balas e chocolates', 'distribuidora de doces e chocolates', 'representante comercial chocolates', 'distribuidora chocolates atacado food service'],
    'distribuidoras de cosméticos': ['distribuidora de cosmeticos', 'distribuidora de cosméticos', 'distribuidoras de cosmeticos', 'distribuidoras de cosméticos', 'distribuidor de cosmeticos', 'distribuidores de cosmeticos', 'cosmeticos atacado', 'cosméticos atacado', 'atacadista de cosmeticos', 'atacado de cosmeticos', 'fornecedor de cosmeticos', 'fornecedora de cosméticos', 'comercio atacadista de cosmeticos', 'comércio atacadista de cosméticos', 'distribuidora de maquiagem atacado', 'distribuidora de produtos para cabelo atacado', 'distribuidora de cremes faciais atacado', 'distribuidora de hidratantes atacado', 'distribuidora de produtos de beleza atacado', 'distribuidora de cosmeticos para salao', 'distribuidora de cosméticos para salão', 'distribuidora de cosmeticos profissionais', 'distribuidora de cosméticos profissionais', 'distribuidora de marcas de cosmeticos', 'distribuidora de marcas de cosméticos', 'distribuidora de cosmeticos importados atacado', 'distribuidora de cosméticos importados atacado', 'distribuidora de cosmeticos nacionais atacado', 'distribuidora de cosméticos nacionais atacado', 'distribuidora de cosmeticos veganos atacado', 'distribuidora de cosméticos veganos atacado', 'distribuidora de cosmeticos naturais atacado', 'distribuidora de cosméticos naturais atacado', 'distribuidora de make atacado', 'distribuidora de skincare atacado', 'distribuidora de tinta de cabelo atacado', 'distribuidora de progressiva atacado', 'distribuidora de produtos para barbearia atacado', 'distribuidora de produtos esteticos atacado', 'distribuidora de produtos estéticos atacado', 'representante comercial cosmeticos', 'distribuidora cosmeticos para revenda'],
    'distribuidoras de perfumes': ['distribuidora de perfumes', 'distribuidoras de perfumes', 'distribuidor de perfumes', 'distribuidores de perfumes', 'perfumes atacado', 'atacadista de perfumes', 'atacado de perfumes', 'fornecedor de perfumes', 'fornecedora de perfumes', 'comercio atacadista de perfumes', 'comércio atacadista de perfumes', 'distribuidora de perfumes importados atacado', 'distribuidora de perfumes nacionais atacado', 'distribuidora de perfumes contratipos', 'distribuidora de perfumaria fina', 'distribuidora de perfumaria atacado', 'distribuidora de perfumes femininos atacado', 'distribuidora de perfumes masculinos atacado', 'distribuidora de perfumes infantis atacado', 'distribuidora de perfumes premium atacado', 'distribuidora de perfumes para revenda', 'distribuidora de fragrancias atacado', 'distribuidora de fragrâncias atacado', 'distribuidora de eau de toilette atacado', 'distribuidora de eau de parfum atacado', 'distribuidora de aguas de colonia atacado', 'distribuidora de águas de colônia atacado', 'distribuidora de body splash atacado', 'distribuidora de hidratantes perfumados atacado', 'distribuidora perfumes para perfumarias', 'distribuidora de perfumes para lojas', 'distribuidora de perfumes contratipo importado', 'fornecedor atacadista de perfumes', 'distribuidora boticario atacado', 'distribuidora boticário atacado', 'distribuidora avon atacado', 'distribuidora natura atacado', 'representante comercial perfumes', 'distribuidora perfumes para revendedoras', 'fornecedora de perfumes premium'],
    'distribuidoras de higiene e limpeza': ['distribuidora de higiene', 'limpeza atacado', 'produtos de limpeza atacado', 'higiene e limpeza', 'distribuidor de produtos de higiene', 'atacado de limpeza e higiene', 'atacadista de material de limpeza', 'produtos de higiene e limpeza atacado', 'material de higiene atacado', 'saneantes atacado', 'distribuidora de higiene e limpeza', 'distribuidor de higiene e limpeza', 'distribuidores de higiene e limpeza', 'distribuidoras de higiene e limpeza'],
    'distribuidoras de material de construção': ['distribuidora de material de construcao', 'distribuidora de material de construção', 'distribuidora de materiais de construcao', 'distribuidora de materiais de construção', 'atacado de material de construcao', 'atacado de material de construção', 'atacadista de construcao', 'atacadista de construção', 'atacadista de material de construcao', 'atacadista de material de construção', 'atacadista de materiais', 'distribuidor de cimento', 'distribuidor de tijolo', 'distribuidor de aco', 'distribuidor de aço', 'distribuidor de ferro', 'distribuidor de telhas', 'distribuidor de tintas', 'distribuidor de hidraulica', 'distribuidor de hidráulica', 'distribuidor de eletrica', 'distribuidor de elétrica', 'distribuidor de pisos', 'distribuidor de revestimentos', 'distribuidor de ferragens', 'distribuidor de areia', 'distribuidor de brita', 'distribuidor de cal', 'distribuidor de argamassa', 'distribuidor de gesso', 'distribuidor de drywall', 'distribuidor de madeiras', 'distribuidor de cimento e cal', 'distribuidor de porcelanato', 'distribuidor de azulejos', 'distribuidor de ceramica', 'distribuidor de cerâmica', 'distribuidor de marmore', 'distribuidor de mármore', 'distribuidor de granito', 'distribuidor de aluminio', 'distribuidor de alumínio', 'distribuidor de esquadrias', 'home center atacado', 'distribuidor de acabamentos', 'atacado de ferragens', 'depósito atacadista de construção', 'deposito atacadista de construcao', 'atacadista de materiais para obra', 'construcao atacado distribuidor', 'centro de distribuicao construcao', 'distribuidor de material de construcao', 'distribuidor de materiais de construcao', 'distribuidores de material de construcao', 'distribuidoras de material de construcao', 'distribuidoras de materiais de construcao', 'comercial de cimento', 'comercial de construcao', 'comercial de construção', 'comercial atacadista', 'representacao de cimento', 'representação de cimento', 'representacao de tintas', 'representação de tintas', 'representacao construcao', 'cimento atacado', 'tijolo atacado', 'tintas atacado', 'ferragens atacado'],
    'distribuidoras de ferragens': ['distribuidora de ferragens', 'distribuidoras de ferragens', 'distribuidor de ferragens', 'distribuidores de ferragens', 'ferragens atacado', 'atacadista de ferragens', 'atacado de ferragens', 'fornecedor de ferragens', 'fornecedora de ferragens', 'parafusos atacado', 'distribuidora de parafusos', 'distribuidor de parafusos', 'distribuidora de fixadores atacado', 'distribuidor de fixadores', 'distribuidora de porcas e arruelas', 'distribuidora de porcas atacado', 'distribuidora de arruelas atacado', 'distribuidora de fechaduras atacado', 'distribuidora de dobradicas atacado', 'distribuidora de dobradiças atacado', 'distribuidora de cadeados atacado', 'distribuidora de ferramentas atacado', 'distribuidora de chaves atacado', 'distribuidora de pregos atacado', 'distribuidora de fitas metricas atacado', 'distribuidora de fitas métricas atacado', 'distribuidora de ferragens para construcao atacado', 'distribuidora de ferragens para construção atacado', 'distribuidora de ferragens para moveleiros atacado', 'distribuidora de ferragens para serralheria atacado', 'distribuidora de puxadores atacado', 'distribuidora de trincos atacado', 'distribuidora de roldanas atacado', 'distribuidora de correntes atacado', 'distribuidora de cantoneiras atacado', 'comercio atacadista de ferragens', 'comércio atacadista de ferragens', 'representante comercial ferragens'],
    'distribuidoras de combustíveis': ['distribuidora de combustiveis', 'combustiveis', 'posto de combustivel', 'gasolina atacado', 'distribuidora de combustíveis', 'distribuidor de combustiveis', 'distribuidores de combustiveis', 'distribuidoras de combustiveis'],
    'distribuidoras de epi': ['distribuidora de epi', 'distribuidoras de epi', 'distribuidor de epi', 'distribuidores de epi', 'epi atacado', 'epis atacado', 'atacadista de epi', 'atacado de epi', 'fornecedor de epi', 'fornecedora de epi', 'distribuidora de equipamentos de protecao individual', 'distribuidora de equipamentos de proteção individual', 'distribuidor de equipamentos de protecao', 'distribuidor de equipamentos de proteção', 'distribuidora de capacetes atacado', 'distribuidora de luvas de seguranca atacado', 'distribuidora de luvas de segurança atacado', 'distribuidora de oculos de protecao atacado', 'distribuidora de óculos de proteção atacado', 'distribuidora de mascaras de seguranca atacado', 'distribuidora de máscaras de segurança atacado', 'distribuidora de protetor auricular atacado', 'distribuidora de calcado de seguranca atacado', 'distribuidora de calçado de segurança atacado', 'distribuidora de bota de seguranca atacado', 'distribuidora de bota de segurança atacado', 'distribuidora de uniformes industriais atacado', 'distribuidora de uniformes profissionais atacado', 'distribuidora de cinto de seguranca trabalho', 'distribuidora de cinto de segurança trabalho', 'distribuidora de talabarte atacado', 'distribuidora de epi para construcao civil', 'distribuidora de epi para construção civil', 'distribuidora de epi para industria', 'distribuidora de epi para indústria', 'distribuidora de protecao respiratoria', 'distribuidora de proteção respiratória', 'distribuidora de mascara n95 atacado', 'distribuidora de máscara n95 atacado', 'comercio atacadista de epi', 'comércio atacadista de epi', 'representante comercial epi'],
    'distribuidoras de material de escritório': ['distribuidora de material de escritorio', 'papelaria atacado', 'material de escritorio', 'distribuidora de material de escritório', 'distribuidor de material de escritorio', 'distribuidores de material de escritorio', 'distribuidoras de material de escritorio'],
    'distribuidoras de equipamentos médicos': ['distribuidora de equipamentos medicos', 'distribuidora de equipamentos médicos', 'distribuidor de equipamentos medicos', 'distribuidor de equipamentos médicos', 'distribuidora de equipamentos hospitalares', 'distribuidor de equipamentos hospitalares', 'distribuidora de produtos hospitalares', 'distribuidora produtos hospitalares', 'distribuidor de produtos hospitalares', 'distribuidora de material hospitalar', 'distribuidor de material hospitalar', 'distribuidora de materiais hospitalares', 'distribuidora de instrumental medico', 'distribuidora de instrumental cirurgico', 'distribuidora de instrumental hospitalar', 'distribuidora de mobiliario hospitalar', 'distribuidora de autoclaves', 'distribuidora de aparelhos medicos', 'distribuidora de aparelhos hospitalares', 'distribuidora de equipamentos odontologicos', 'distribuidor de equipamentos odontologicos', 'distribuidora de equipamentos para fisioterapia', 'distribuidora de equipamentos de diagnostico', 'distribuidora de equipamentos para uti', 'fornecedor de equipamentos medicos', 'fornecedor de equipamentos médicos', 'fornecedor de equipamentos hospitalares', 'fornecedora de produtos hospitalares', 'comercio de equipamentos medicos', 'comércio de equipamentos médicos', 'comercio de equipamentos hospitalares', 'comercio de produtos hospitalares', 'comercio de material hospitalar', 'comercio atacadista de equipamentos medicos', 'comercio atacadista de produtos hospitalares', 'comercio atacadista hospitalar', 'atacadista de produtos hospitalares', 'atacado de equipamentos medicos', 'atacado hospitalar', 'representante de equipamentos hospitalares', 'representante de equipamentos medicos', 'representacao de produtos hospitalares', 'importadora de equipamentos medicos', 'importadora de produtos hospitalares', 'distribuidores de equipamentos medicos', 'distribuidoras de equipamentos medicos'],
    'distribuidoras de utilidades domésticas': ['distribuidora de utilidades domesticas', 'distribuidora de utilidades domésticas', 'distribuidoras de utilidades domesticas', 'distribuidoras de utilidades domésticas', 'distribuidor de utilidades domesticas', 'distribuidores de utilidades domesticas', 'utilidades domesticas atacado', 'utilidades domésticas atacado', 'utensilios atacado', 'utensílios atacado', 'atacadista de utilidades domesticas', 'atacadista de utilidades domésticas', 'atacado de utilidades para casa', 'fornecedor de utilidades domesticas', 'fornecedora de utilidades domésticas', 'distribuidora de panelas atacado', 'distribuidora de talheres atacado', 'distribuidora de pratos atacado', 'distribuidora de copos atacado', 'distribuidora de jogo americano atacado', 'distribuidora de tabuas atacado', 'distribuidora de tábuas atacado', 'distribuidora de potes plasticos atacado', 'distribuidora de potes plásticos atacado', 'distribuidora de utensilios para cozinha atacado', 'distribuidora de utensílios para cozinha atacado', 'distribuidora de organizadores atacado', 'distribuidora de cestos atacado', 'distribuidora de produtos para casa atacado', 'distribuidora de utilidades para o lar atacado', 'distribuidora de cama mesa banho atacado', 'distribuidora de cama, mesa e banho atacado', 'distribuidora de eletroportateis utilidades', 'distribuidora de eletroportáteis utilidades', 'distribuidora de bazar atacado', 'distribuidora utensilios domesticos atacado', 'distribuidora utensílios domésticos atacado', 'comercio atacadista utilidades domesticas', 'comércio atacadista utilidades domésticas', 'representante comercial utilidades domesticas'],
    'distribuidoras de madeiras': ['distribuidora de madeiras', 'distribuidoras de madeiras', 'distribuidor de madeiras', 'distribuidores de madeiras', 'madeireira', 'madeireiras', 'madeira atacado', 'deposito de madeira', 'depósito de madeira', 'depositos de madeira', 'depósitos de madeira', 'atacadista de madeira', 'atacado de madeira', 'fornecedor de madeira', 'fornecedora de madeira', 'distribuidora de madeira serrada', 'distribuidora de madeira beneficiada', 'distribuidora de madeira para construcao', 'distribuidora de madeira para construção', 'distribuidora de mdf atacado', 'distribuidora de mdp atacado', 'distribuidora de osb atacado', 'distribuidora de compensado atacado', 'distribuidora de compensados', 'distribuidora de tabuas atacado', 'distribuidora de tábuas atacado', 'distribuidora de pinus atacado', 'distribuidora de eucalipto atacado', 'distribuidora de madeira nobre atacado', 'distribuidora de madeira para forma', 'distribuidora de madeira para fôrma', 'distribuidora de pallets madeireira', 'distribuidora de palanques madeira', 'distribuidora de moldura de madeira atacado', 'distribuidora de pisos de madeira atacado', 'distribuidora de portas de madeira atacado', 'distribuidora de janelas de madeira atacado', 'distribuidora de madeira para moveleiros', 'distribuidora de madeira para construcao civil', 'distribuidora de madeira para construção civil', 'comercio atacadista de madeiras', 'comércio atacadista de madeiras'],
    'distribuidoras de material elétrico': ['distribuidora de material eletrico', 'distribuidora de material elétrico', 'distribuidoras de material eletrico', 'distribuidoras de material elétrico', 'distribuidor de material eletrico', 'distribuidores de material eletrico', 'material eletrico atacado', 'material elétrico atacado', 'eletrica atacado', 'elétrica atacado', 'atacadista de material eletrico', 'atacado de material eletrico', 'fornecedor de material eletrico', 'fornecedora de material elétrico', 'distribuidora de fios eletricos atacado', 'distribuidora de fios elétricos atacado', 'distribuidora de cabos eletricos atacado', 'distribuidora de cabos elétricos atacado', 'distribuidora de disjuntores atacado', 'distribuidora de tomadas e interruptores atacado', 'distribuidora de eletrodutos atacado', 'distribuidora de quadros eletricos atacado', 'distribuidora de quadros elétricos atacado', 'distribuidora de iluminacao atacado', 'distribuidora de iluminação atacado', 'distribuidora de luminarias atacado', 'distribuidora de luminárias atacado', 'distribuidora de lampadas atacado', 'distribuidora de lâmpadas atacado', 'distribuidora de led atacado', 'distribuidora de transformadores atacado', 'distribuidora de motores eletricos atacado', 'distribuidora de motores elétricos atacado', 'distribuidora de painel eletrico atacado', 'distribuidora de painel elétrico atacado', 'distribuidora de eletrocalha atacado', 'distribuidora de cabos blindados atacado', 'distribuidora prysmian', 'distribuidora siemens atacado', 'distribuidora schneider atacado', 'distribuidora weg atacado', 'comercio atacadista de material eletrico', 'comércio atacadista de material elétrico'],
    'distribuidoras de papel': ['distribuidora de papel', 'distribuidoras de papel', 'distribuidor de papel', 'distribuidores de papel', 'papel atacado', 'papelao atacado', 'papelão atacado', 'atacadista de papel', 'atacado de papel', 'fornecedor de papel', 'fornecedora de papel', 'distribuidora de papel sulfite atacado', 'distribuidora de papel a4 atacado', 'distribuidora de papel toalha atacado', 'distribuidora de papel higienico atacado', 'distribuidora de papel higiênico atacado', 'distribuidora de papelao ondulado atacado', 'distribuidora de papelão ondulado atacado', 'distribuidora de bobinas de papel atacado', 'distribuidora de papel kraft atacado', 'distribuidora de papel para impressao atacado', 'distribuidora de papel para impressão atacado', 'distribuidora de papel cartao atacado', 'distribuidora de papel cartão atacado', 'distribuidora de papel offset atacado', 'distribuidora de papel jornal atacado', 'distribuidora de papel reciclado atacado', 'distribuidora de papel especial atacado', 'distribuidora de papelao para embalagem', 'distribuidora de papelão para embalagem', 'distribuidora de embalagens de papel atacado', 'distribuidora de papel para grafica atacado', 'distribuidora de papel para gráfica atacado', 'distribuidora de papel para escritorio atacado', 'distribuidora de papel para escritório atacado', 'distribuidora de papel descartavel atacado', 'distribuidora de papel descartável atacado', 'distribuidora de guardanapos de papel atacado', 'comercio atacadista de papel', 'comércio atacadista de papel', 'representante comercial papel'],
    'empresas de manutenção industrial': ['manutencao industrial', 'manutencao de maquinas', 'manutencao preventiva', 'manutencao corretiva', 'manutencao de equipamentos', 'manutenção de equipamentos', 'manutencao corretiva industrial', 'manutenção corretiva industrial', 'assistencia tecnica industrial', 'assistência técnica industrial', 'servicos de manutencao industrial', 'empresa de manutencao de maquinas', 'manutencao mecanica industrial'],
    // ===== TOP 50 EXPANSÕES (categorias mais buscadas) =====
    'construtoras de steel frame': ['steel frame', 'construtora steel frame', 'obra steel frame', 'casa em steel frame', 'sistema steel frame', 'light steel frame', 'lsf', 'construcao a seco', 'construção a seco', 'engenharia steel frame', 'estrutura steel frame', 'perfis steel frame', 'painel osb', 'placa cimenticia', 'placa cimentícia', 'galpao steel frame', 'aço galvanizado', 'aco galvanizado', 'obra a seco', 'sobrado steel frame', 'frame metálico', 'frame metalico', 'industrializado', 'sistema construtivo a seco', 'steel deck', 'wood frame', 'construtora industrializada'],
    'empresas de construção a seco': ['construcao a seco', 'construção a seco', 'obra a seco', 'sistema a seco', 'steel frame', 'wood frame', 'drywall', 'gesso acartonado', 'light steel frame', 'lsf', 'painel osb', 'placa cimenticia', 'placa cimentícia', 'divisorias drywall', 'divisórias drywall', 'forro de gesso', 'forro drywall', 'paredes drywall', 'industrializado', 'engenharia a seco', 'arquitetura a seco', 'sistema construtivo a seco', 'montagem a seco', 'frame metalico', 'frame metálico', 'isolamento termoacustico', 'isolamento termoacústico', 'reforma a seco', 'obra rapida', 'obra rápida'],
    'empresas de construção modular': ['modular', 'construcao modular', 'construção modular', 'sistema modular', 'modulo habitacional', 'módulo habitacional', 'casa modular', 'obra modular', 'engenharia modular', 'arquitetura modular', 'prefabricado modular', 'pré-fabricado modular', 'modulos pre-fabricados', 'módulos pré-fabricados', 'container modular', 'casa container', 'escritorio modular', 'escritório modular', 'banheiro modular', 'quartos modulares', 'industrializacao modular', 'industrialização modular', 'offsite construction', 'construcao industrializada', 'construção industrializada', 'projeto modular', 'modular building', 'sistema construtivo modular', 'obra rapida', 'obra rápida', 'expansao modular', 'off site construction', 'modular construction', 'modulos construtivos', 'módulos construtivos'],
    'construtoras de edifícios comerciais': ['edificio comercial', 'edifício comercial', 'predio comercial', 'prédio comercial', 'construtora comercial', 'obra comercial', 'sala comercial', 'torre comercial', 'centro empresarial', 'edificios corporativos', 'edifícios corporativos', 'escritorios', 'escritórios', 'retrofit comercial', 'incorporadora comercial', 'engenharia comercial', 'obra corporativa', 'torre de escritorios', 'torre de escritórios', 'build to suit', 'bts', 'centro empresarial corporativo', 'laje corporativa', 'predio de escritorios', 'prédio de escritórios', 'obra civil comercial', 'edificio multiuso', 'edifício multiuso', 'empreendimento comercial', 'construcao comercial', 'construção comercial'],
    'construtoras de wood frame': ['wood frame', 'construtora wood frame', 'obra wood frame', 'casa em wood frame', 'casa de madeira', 'estrutura de madeira', 'sistema wood frame', 'engenharia wood frame', 'madeira engenheirada', 'clt cross laminated timber', 'clt', 'painel de madeira', 'frame de madeira', 'construcao em madeira', 'construção em madeira', 'steel e wood frame', 'industrializado em madeira', 'arquitetura wood frame', 'casa pre-fabricada em madeira', 'casa pré-fabricada em madeira', 'wood building', 'madeira estrutural', 'osb wood frame', 'painel osb', 'isolamento termoacustico', 'isolamento termoacústico', 'sistema construtivo em madeira', 'madeireira estrutural', 'obra a seco em madeira', 'wood frame brasil'],
    'empresas de contech (construção tech)': ['contech', 'construtech', 'construcao tech', 'construção tech', 'tecnologia para construcao', 'tecnologia para construção', 'software para construcao', 'software para construção', 'bim', 'modelagem bim', 'plataforma bim', 'startup construcao', 'startup construção', 'proptech', 'gestao de obras', 'gestão de obras', 'erp construcao', 'erp construção', 'automatizacao da obra', 'automatização da obra', 'digitalizacao da construcao', 'digitalização da construção', 'plataforma de obras', 'app para construcao', 'app para construção', 'iot construcao', 'iot construção', 'drone para obras', 'impressao 3d construcao', 'impressão 3d construção', 'realidade aumentada construcao', 'industria 4.0 construcao', 'indústria 4.0 construção', 'industrializacao da construcao'],
    'construtoras de pontes e viadutos': ['construtora de pontes', 'construtora de viadutos', 'ponte', 'viaduto', 'obra de arte especial', 'oae', 'engenharia de pontes', 'obras de infraestrutura', 'passarela', 'ponte rodoviaria', 'ponte rodoviária', 'ponte ferroviaria', 'ponte ferroviária', 'viaduto urbano', 'obra rodoviaria', 'obra rodoviária', 'infraestrutura viaria', 'infraestrutura viária', 'engenharia rodoviaria', 'engenharia rodoviária', 'engenharia ferroviaria', 'engenharia ferroviária', 'construcao pesada', 'construção pesada', 'obras pesadas', 'dnit obras', 'passagem inferior', 'passagem superior', 'estrutura de concreto protendido', 'obra de transposicao', 'obra de transposição', 'engenharia de transportes', 'tuneis e pontes'],
    'construtoras de habitação popular': ['habitacao popular', 'habitação popular', 'minha casa minha vida', 'mcmv', 'casa popular', 'casas populares', 'construtora habitacional', 'obra habitacional', 'empreendimento habitacional', 'conjunto habitacional', 'condominio popular', 'condomínio popular', 'programa habitacional', 'habitacao social', 'habitação social', 'casa verde e amarela', 'obra de interesse social', 'his', 'hmp', 'engenharia habitacional', 'incorporadora popular', 'obras populares', 'construtora cef', 'obra com cef', 'financiamento habitacional', 'casa propria', 'casa própria', 'urbanizacao', 'urbanização', 'loteamento popular', 'empreendimento social', 'construcao habitacional'],
    'empresas de construção industrializada': ['construcao industrializada', 'construção industrializada', 'industrializacao da construcao', 'industrialização da construção', 'sistema construtivo industrializado', 'offsite construction', 'pre-fabricado', 'pré-fabricado', 'pre-moldado', 'pré-moldado', 'steel frame', 'wood frame', 'modular', 'casas modulares', 'painel pre-fabricado', 'painel pré-fabricado', 'engenharia industrializada', 'arquitetura industrializada', 'obra industrializada', 'industria da construcao', 'indústria da construção', 'fabrica de elementos construtivos', 'industrializacao habitacional', 'industrialização habitacional', 'kit construtivo', 'sistema kit', 'fabricante de modulos', 'fabricante de módulos', 'obra rapida', 'obra rápida', 'tecnologia construtiva', 'construcao 4.0', 'construção 4.0'],
    'fabricantes de implementos agrícolas': ['implementos agricolas', 'implementos agrícolas', 'fabrica de implementos', 'fábrica de implementos', 'maquinas agricolas', 'máquinas agrícolas', 'plantadeira', 'colheitadeira', 'pulverizador', 'arado', 'grade agricola', 'grade agrícola', 'semeadora', 'distribuidor de adubo', 'silos agricolas', 'silos agrícolas', 'indústria agrícola', 'industria agricola', 'equipamentos agricolas', 'equipamentos agrícolas', 'fabricante agricola', 'fabricante agrícola', 'tracionados agricolas', 'tracionados agrícolas', 'reboque agricola', 'reboque agrícola', 'carreta agricola', 'carreta agrícola', 'roçadeira agricola', 'roçadeira agrícola', 'enfardadora', 'agroindustria mecanica', 'metalurgica agricola', 'metalúrgica agrícola', 'solda agricola'],
    'construtoras de resorts': ['construtora de resort', 'obra de resort', 'resort', 'hotel resort', 'complexo turistico', 'complexo turístico', 'engenharia para resort', 'construcao de resort', 'construção de resort', 'incorporadora de resort', 'empreendimento turistico', 'empreendimento turístico', 'spa resort', 'all inclusive', 'condominio resort', 'condomínio resort', 'obra hoteleira', 'construcao hoteleira', 'construção hoteleira', 'engenharia hoteleira', 'arquitetura de resort', 'beach resort', 'eco resort', 'resort de luxo', 'obra de hotel cinco estrelas', 'complexo de lazer', 'parque tematico', 'parque temático', 'obra de pousada', 'construcao de pousada', 'obra turistica'],
    'construtoras de túneis': ['construtora de tuneis', 'construtora de túneis', 'tunel', 'túnel', 'obra de tunel', 'obra de túnel', 'engenharia de tuneis', 'engenharia de túneis', 'obras de infraestrutura', 'tunelamento', 'tbm', 'tunnel boring machine', 'escavacao subterranea', 'escavação subterrânea', 'obras subterraneas', 'obras subterrâneas', 'metro tunel', 'metrô túnel', 'tunel rodoviario', 'túnel rodoviário', 'tunel ferroviario', 'túnel ferroviário', 'geotecnia', 'obras de arte especial', 'oae', 'passagem subterranea', 'passagem subterrânea', 'engenharia geotecnica', 'engenharia geotécnica', 'construcao pesada', 'construção pesada', 'obras pesadas', 'obra civil subterranea', 'mineracao tunel'],
    'empresas de fachadas ventiladas': ['fachada ventilada', 'fachadas ventiladas', 'sistema de fachada ventilada', 'revestimento de fachada', 'revestimento de fachadas', 'envoltoria de edificios', 'envoltória de edifícios', 'painel de fachada', 'paineis de fachada', 'painéis de fachada', 'fachada em ceramica', 'fachada em cerâmica', 'fachada em porcelanato', 'fachada em aluminio', 'fachada em alumínio', 'fachada em acm', 'acm fachada', 'painel acm', 'curtain wall', 'pele de vidro', 'vidro estrutural', 'envidracamento', 'envidraçamento', 'revestimento externo', 'arquitetura de fachada', 'retrofit de fachada', 'fachada arquitetonica', 'fachada arquitetônica', 'sistema construtivo fachada', 'isolamento de fachada', 'fixacao de fachada', 'fixação de fachada', 'engenharia de fachadas', 'consultoria fachadas', 'projeto de fachada', 'fachada drenada e ventilada'],
    'empresas de reforma de fachadas': ['fachada', 'fachadas', 'reforma de fachada', 'reformas de fachadas', 'retrofit de fachada', 'restauracao de fachada', 'restauração de fachada', 'manutencao de fachadas', 'manutenção de fachadas', 'pintura de fachadas', 'limpeza de fachadas', 'impermeabilizacao de fachadas', 'impermeabilização de fachadas', 'revestimento de fachadas', 'rapel para fachadas', 'servico de rapel', 'serviço de rapel', 'rapel industrial', 'recuperacao de fachada', 'recuperação de fachada', 'tratamento de fachadas', 'reforma predial', 'reforma de edificios', 'reforma de edifícios', 'retrofit predial', 'modernizacao de fachadas', 'modernização de fachadas', 'revitalizacao de fachadas', 'revitalização de fachadas', 'engenharia de fachadas', 'servicos verticais', 'serviços verticais', 'fachada nova', 'restauro de fachada', 'reforma comercial fachada', 'fachada predial reforma', 'revestimento de fachada', 'pintura de fachada', 'limpeza de fachada', 'manutencao de fachada', 'manutenção de fachada'],
    'agroindústrias de açúcar mascavo': ['agroindustria de acucar mascavo', 'agroindústria de açúcar mascavo', 'acucar mascavo', 'açúcar mascavo', 'fabrica de acucar mascavo', 'fábrica de açúcar mascavo', 'engenho de acucar mascavo', 'engenho de açúcar mascavo', 'producao de acucar mascavo', 'produção de açúcar mascavo', 'industria de acucar mascavo', 'indústria de açúcar mascavo', 'agroindustria de cana', 'agroindústria de cana', 'engenho artesanal', 'acucar mascavo organico', 'açúcar mascavo orgânico', 'acucar mascavo natural', 'melado de cana', 'melaço de cana', 'rapadura', 'fabrica de rapadura', 'engenho de rapadura', 'acucar demerara', 'açúcar demerara', 'acucar cristal artesanal', 'agroindustria familiar', 'agroindústria familiar', 'engenho de cana', 'beneficiamento de cana', 'agroindustria sucroalcooleira artesanal', 'cooperativa de cana', 'agroindustria de melado', 'cachaca de alambique', 'cachaça de alambique', 'aguardente artesanal', 'agroindustria organica', 'agroindústria orgânica', 'produtor de mascavo', 'produtor de açúcar mascavo'],
    'agroindústrias de queijos': ['agroindustria de queijos', 'agroindústria de queijos', 'queijaria artesanal', 'queijaria industrial', 'fabrica de queijos', 'fábrica de queijos', 'industria de queijos', 'indústria de queijos', 'queijo artesanal', 'queijo minas', 'queijo mussarela', 'queijo mussarela artesanal', 'queijo prato', 'queijo cheddar', 'queijo coalho', 'queijo serrano', 'queijo canastra', 'queijo da serra', 'queijo curado', 'queijo maturado', 'queijo defumado', 'queijo provolone', 'queijo parmesao', 'queijo parmesão', 'queijo gorgonzola', 'queijo brie', 'queijo camembert', 'queijo gouda', 'queijo de cabra', 'queijo de bufala', 'queijo de búfala', 'queijaria', 'laticinio artesanal', 'laticínio artesanal', 'queijaria mineira', 'queijaria gaucha', 'queijaria gaúcha', 'queijaria de fazenda', 'agroindustria familiar de queijos', 'agroindústria familiar de queijos', 'cooperativa de queijos', 'queijaria organica', 'queijaria orgânica', 'produtor de queijos', 'beneficiamento de leite queijaria'],
    'lojas de cama': ['loja de cama', 'lojas de cama', 'loja de cama mesa e banho', 'cama mesa e banho', 'enxoval', 'loja de enxoval', 'roupa de cama', 'roupas de cama', 'jogo de cama', 'jogos de cama', 'lencol', 'lençol', 'colchas', 'edredons', 'cobertores', 'loja de roupa de cama', 'loja de cobertores', 'loja de toalhas', 'toalhas de banho', 'loja de roupa de mesa', 'toalha de mesa', 'loja de jogo americano', 'loja de fronhas', 'loja de cobertor casal', 'loja de cobertor solteiro', 'loja de protetor de colchao', 'loja de capa de colchao', 'loja de travesseiros', 'cama box loja', 'loja de mantas', 'loja de almofadas', 'loja de cortinas e cama', 'loja de roupa de cama infantil', 'loja enxoval bebe', 'loja enxoval bebê', 'loja casa cama mesa banho', 'loja produtos para o lar', 'loja artigos de cama', 'magazine cama mesa e banho'],
    'mesa e banho': ['cama mesa e banho', 'mesa e banho', 'loja de mesa e banho', 'loja de toalhas', 'toalhas de banho', 'toalhas de mesa', 'jogo americano', 'toalha de rosto', 'toalha de mao', 'toalha de mão', 'enxoval', 'loja de enxoval', 'roupa de mesa', 'guardanapo', 'guardanapos', 'loja de guardanapos', 'loja de toalha de mesa', 'tapete de banheiro', 'loja de tapete de banheiro', 'cortina de banheiro', 'loja de cortina de banheiro', 'jogo de banheiro', 'loja de jogo de banheiro', 'loja de roupoes', 'loja de roupões', 'loja de toalha de praia', 'toalha de praia', 'loja de manta', 'loja de toalha de piscina', 'loja de panos de prato', 'panos de prato', 'loja de tecidos para mesa', 'tecidos para mesa', 'loja de avental', 'loja de toalha gourmet', 'jogo americano de tecido', 'toalha branca para hotel', 'toalha hospitalar', 'industria de cama mesa e banho', 'distribuidora de cama mesa e banho', 'loja casa cama mesa banho', 'magazine cama mesa e banho'],

    // ===== CATEGORIAS ADICIONADAS — antes sem mapeamento FTS =====
    // Bistrôs: only specific terms, no generic "chef"/"gourmet"
    'bistrôs': ['bistro', 'bistrô', 'bistros', 'bistrôs', 'brasserie', 'restaurante bistro', 'bistrô restaurante', 'fine dining', 'restaurante autoral', 'cozinha autoral', 'menu degustacao', 'menu degustação', 'alta gastronomia restaurante'],
    'pubs': ['pub', 'pubs', 'irish pub', 'english pub', 'pub bar', 'brewpub', 'brew pub', 'gastropub', 'gastro pub', 'pub cervejeiro', 'pub artesanal', 'pub ingles', 'pub inglês', 'public house', 'ale house', 'pub e restaurante', 'pub e burger', 'pub bar e restaurante'],
    // Choperias: remove generic "cervejaria" which conflicts with brewery segment
    'choperias': ['choperia', 'choperias', 'chopperia', 'chopperias', 'chopp', 'chope', 'casa do chopp', 'casa do chope', 'bar de chopp', 'bar do chopp', 'bar e choperia', 'chopp gelado', 'chope artesanal', 'chopp artesanal', 'chopp brahma', 'choperia express'],
    'dark kitchens': ['dark kitchen', 'dark kitchens', 'cloud kitchen', 'cloud kitchens', 'cozinha virtual', 'cozinha fantasma', 'ghost kitchen', 'cozinha compartilhada', 'delivery kitchen', 'cozinha delivery', 'restaurante delivery', 'cozinha industrial delivery', 'delivery only', 'restaurante virtual'],
    // Orgânicos: remove overly generic "natural", "saudavel" — too broad
    'lojas de produtos orgânicos': ['organico', 'orgânico', 'organicos', 'orgânicos', 'produtos organicos', 'produtos orgânicos', 'loja organica', 'loja orgânica', 'mercado organico', 'mercado orgânico', 'produtos naturais', 'loja natural', 'emporio natural', 'empório natural', 'loja de granel', 'alimentos naturais', 'alimentos organicos', 'feira organica'],
    'adegas e distribuidoras de vinhos': ['adega', 'adegas', 'vinho', 'vinhos', 'enoteca', 'wine', 'wine bar', 'wine house', 'wine shop', 'casa de vinhos', 'cave de vinhos', 'distribuidora de vinhos', 'importadora de vinhos', 'emporio de vinhos', 'empório de vinhos', 'sommelier', 'vinoteca', 'loja de vinhos', 'vinhoteca', 'casa do vinho', 'mundo do vinho'],
    // Distribuidoras: terms MUST include "distribuid/atacado/deposito" to avoid matching retail stores
    'distribuidoras de food service': ['distribuidora de alimentos', 'distribuidor de alimentos', 'atacado de alimentos', 'atacadista de alimentos', 'distribuidora food service', 'distribuidora alimenticia', 'distribuidora alimentícia', 'fornecedora de alimentos', 'atacadao de alimentos', 'atacadão de alimentos', 'deposito de alimentos', 'depósito de alimentos'],
    'distribuidoras de frios': ['distribuidora de frios', 'distribuidor de frios', 'atacado de frios', 'atacadista de frios', 'distribuidora de embutidos e frios', 'frios atacado', 'embutidos atacado', 'deposito de frios', 'depósito de frios'],
    'distribuidoras de laticínios': ['distribuidora de laticinios', 'distribuidora de laticínios', 'distribuidor de laticinios', 'atacado de laticinios', 'atacadista de laticinios', 'distribuidora de leite', 'distribuidora de queijo', 'distribuidora de iogurte'],
    'distribuidoras de pescados': ['distribuidora de pescados', 'distribuidora de peixes', 'distribuidor de pescados', 'atacado de peixes', 'atacadista de peixes', 'distribuidora de frutos do mar', 'distribuidora de camarao', 'distribuidora de camarão', 'distribuidora de salmao', 'distribuidora de salmão'],
    'distribuidoras de chocolates': ['distribuidora de chocolates', 'distribuidora de chocolate', 'distribuidor de chocolates', 'atacado de chocolates', 'atacadista de chocolates', 'distribuidora de doces', 'distribuidora de bombons'],
    'distribuidoras de água': ['distribuidora de agua', 'distribuidora de água', 'distribuidor de agua', 'deposito de agua', 'depósito de água', 'distribuidora de agua mineral', 'deposito de agua mineral', 'depósito de água mineral'],
    'distribuidoras de refrigerantes': ['distribuidora de refrigerantes', 'distribuidora de refrigerante', 'distribuidor de refrigerantes', 'atacado de refrigerantes', 'distribuidora de bebidas', 'deposito de refrigerantes', 'depósito de refrigerantes', 'distribuidora de sucos'],
    'distribuidoras de cervejas': ['distribuidora de cervejas', 'distribuidora de cerveja', 'distribuidor de cervejas', 'atacado de cervejas', 'deposito de cervejas', 'depósito de cervejas', 'distribuidora de chopp', 'distribuidora de chope', 'distribuidora de bebidas alcoolicas', 'distribuidora de bebidas alcoólicas'],
    // Cosméticos: only distributor-specific terms
    'distribuidoras de cosméticos': ['distribuidora de cosmeticos', 'distribuidora de cosméticos', 'distribuidor de cosmeticos', 'atacado de cosmeticos', 'atacadista de cosmeticos', 'distribuidora de beleza', 'distribuidora de maquiagem', 'distribuidora de produtos de beleza', 'distribuidora capilar'],
    'distribuidoras de perfumes': ['distribuidora de perfumes', 'distribuidora de perfume', 'distribuidor de perfumes', 'atacado de perfumes', 'distribuidora de fragancias', 'distribuidora de fragrâncias', 'importadora de perfumes', 'distribuidora de essencias', 'distribuidora de essências'],
    'distribuidoras de higiene e limpeza': ['distribuidora de higiene', 'distribuidora de limpeza', 'distribuidora de higiene e limpeza', 'distribuidor de limpeza', 'atacado de limpeza', 'atacadista de limpeza', 'distribuidora de produtos de limpeza', 'distribuidora de descartaveis', 'distribuidora de descartáveis', 'distribuidora quimica', 'distribuidora química'],
    'distribuidoras de material de construção': ['distribuidora de material de construcao', 'distribuidora de material de construção', 'distribuidor de material de construcao', 'atacado de construcao', 'atacado de construção', 'deposito de materiais de construcao', 'depósito de materiais de construção'],
    'distribuidoras de ferragens': ['distribuidora de ferragens', 'distribuidor de ferragens', 'atacado de ferragens', 'atacadista de ferragens', 'deposito de ferragens', 'depósito de ferragens'],
    'distribuidoras de autopeças': ['distribuidora de autopecas', 'distribuidora de autopeças', 'distribuidor de autopecas', 'atacado de autopecas', 'distribuidora automotiva', 'distribuidora de pecas automotivas', 'distribuidora de peças automotivas'],
    'distribuidoras de acessórios automotivos': ['distribuidora de acessorios automotivos', 'distribuidora de acessórios automotivos', 'distribuidor de acessorios automotivos', 'distribuidores de acessorios automotivos', 'atacado de acessorios automotivos', 'atacadista de acessorios automotivos', 'acessorios automotivos atacado', 'acessorios para veiculos atacado', 'distribuidora de acessorios para carros', 'distribuidora de acessorios para motos', 'acessorios automotivos', 'acessórios automotivos', 'acessorios para veiculos', 'acessórios para veículos', 'auto acessorios', 'auto acessórios', 'distribuidora de auto acessorios', 'distribuidor de auto acessorios', 'distribuidora de som automotivo', 'som automotivo atacado', 'distribuidora de pneus e acessorios', 'distribuidora de tapetes automotivos', 'distribuidora de capas automotivas', 'distribuidora de rodas e acessorios', 'distribuidora de acessorios e pecas', 'distribuidora de produtos automotivos', 'distribuidor de produtos automotivos', 'atacado de auto acessorios', 'acessorios automotivos para revenda', 'distribuidora de insulfilm', 'distribuidora de alarmes automotivos', 'distribuidora de multimidia automotiva', 'distribuidora de acessorios off road', 'distribuidora de estetica automotiva', 'atacado de estetica automotiva', 'distribuidora automotiva'],
    'distribuidoras de acessorios automotivos': ['distribuidora de acessorios automotivos', 'distribuidora de acessórios automotivos', 'distribuidor de acessorios automotivos', 'distribuidores de acessorios automotivos', 'atacado de acessorios automotivos', 'atacadista de acessorios automotivos', 'acessorios automotivos atacado', 'acessorios para veiculos atacado', 'distribuidora de acessorios para carros', 'distribuidora de acessorios para motos', 'acessorios automotivos', 'acessórios automotivos', 'acessorios para veiculos', 'acessórios para veículos', 'auto acessorios', 'auto acessórios', 'distribuidora de auto acessorios', 'distribuidor de auto acessorios', 'distribuidora de som automotivo', 'som automotivo atacado', 'distribuidora de pneus e acessorios', 'distribuidora de tapetes automotivos', 'distribuidora de capas automotivas', 'distribuidora de rodas e acessorios', 'distribuidora de acessorios e pecas', 'distribuidora de produtos automotivos', 'distribuidor de produtos automotivos', 'atacado de auto acessorios', 'acessorios automotivos para revenda', 'distribuidora de insulfilm', 'distribuidora de alarmes automotivos', 'distribuidora de multimidia automotiva', 'distribuidora de acessorios off road', 'distribuidora de estetica automotiva', 'atacado de estetica automotiva', 'distribuidora automotiva'],
    'distribuidoras de combustíveis': ['distribuidora de combustiveis', 'distribuidora de combustíveis', 'distribuidor de combustiveis', 'distribuidora de gasolina', 'distribuidora de diesel', 'distribuidora de etanol', 'base de distribuicao de combustiveis', 'trf combustiveis'],
    'distribuidoras de epi': ['distribuidora de epi', 'distribuidor de epi', 'distribuidora de equipamentos de protecao', 'distribuidora de equipamentos de proteção', 'distribuidora de seguranca do trabalho', 'distribuidora de segurança do trabalho'],
    'distribuidoras de material de escritório': ['distribuidora de material de escritorio', 'distribuidora de material de escritório', 'distribuidor de escritorio', 'atacado de papelaria', 'atacadista de papelaria', 'distribuidora de papelaria', 'distribuidora de suprimentos de escritorio'],
    'distribuidoras de equipamentos médicos': ['distribuidora de equipamentos medicos', 'distribuidora de equipamentos médicos', 'distribuidor de equipamentos medicos', 'distribuidora hospitalar', 'distribuidora de material hospitalar', 'distribuidora de insumos hospitalares', 'distribuidora de produtos medicos'],
    'distribuidoras de utilidades domésticas': ['distribuidora de utilidades', 'distribuidora de utilidades domesticas', 'distribuidora de utilidades domésticas', 'distribuidor de utilidades', 'atacado de utilidades', 'distribuidora de bazar', 'bazar atacado'],
    'distribuidoras de madeiras': ['distribuidora de madeiras', 'distribuidora de madeira', 'distribuidor de madeiras', 'madeireira', 'deposito de madeiras', 'depósito de madeiras', 'atacado de madeiras', 'serraria'],
    'distribuidoras de material elétrico': ['distribuidora de material eletrico', 'distribuidora de material elétrico', 'distribuidor de material eletrico', 'atacado de material eletrico', 'distribuidora de fios e cabos', 'distribuidora eletrica', 'distribuidora elétrica'],
    'distribuidoras de papel': ['distribuidora de papel', 'distribuidor de papel', 'atacado de papel', 'distribuidora de papeis', 'distribuidora de papéis', 'distribuidora de celulose', 'distribuidora de bobinas'],
    'central de abastecimento (ceasa)': ['ceasa', 'ceagesp', 'central de abastecimento', 'centrais de abastecimento', 'mercado atacadista', 'mercado do produtor', 'entreposto', 'feira atacadista', 'hortifruti atacado'],
    // Siderúrgicas: remove overly generic "aco"/"aço" (matches everything)
    'siderúrgicas': ['siderurgica', 'siderúrgica', 'siderurgicas', 'siderúrgicas', 'siderurgia', 'usina siderurgica', 'industria siderurgica', 'indústria siderúrgica', 'fundição', 'fundicao', 'laminacao', 'laminação', 'metalurgica', 'metalúrgica', 'alto forno', 'ferro gusa', 'aciaria'],
    'hospitais veterinários': ['hospital veterinario', 'hospital veterinário', 'hospitais veterinarios', 'hospitais veterinários', 'clinica veterinaria', 'clínica veterinária', 'veterinario', 'veterinário', 'veterinaria', 'veterinária', 'vet', 'pet hospital', 'centro veterinario', 'pronto socorro animal', 'emergencia veterinaria', 'emergência veterinária', 'hospital animal', 'clinica animal', 'clínica animal'],
    'lojas de lingerie': ['lingerie', 'lingeries', 'loja de lingerie', 'moda intima', 'moda íntima', 'loja de moda intima', 'roupa intima', 'calcinha', 'sutia', 'sutiã', 'underwear', 'intimidades', 'loja de intimidades', 'pijama', 'pijamas', 'camisola', 'casa de lingerie', 'loja de pijamas', 'moda intima feminina', 'cueca', 'boxer'],
    'lojas de revestimentos': ['revestimento', 'revestimentos', 'loja de revestimento', 'pisos e revestimentos', 'porcelanato', 'ceramica', 'cerâmica', 'azulejo', 'piso', 'pisos', 'loja de pisos', 'loja de porcelanato', 'loja de ceramica', 'loja de cerâmica', 'loja de azulejos', 'pastilha', 'pastilhas', 'marmore', 'mármore', 'granito', 'acabamento', 'loja de acabamento', 'pedra natural', 'pedras naturais'],
    'lojas de materiais hidráulicos': ['material hidraulico', 'materiais hidraulicos', 'materiais hidráulicos', 'hidraulica', 'hidráulica', 'loja de hidraulica', 'loja de hidráulica', 'tubos e conexoes', 'tubos e conexões', 'encanamento', 'casa de hidraulica', 'bombas hidraulicas', 'bombas hidráulicas', 'registros e valvulas', 'torneiras', 'caixa dagua'],
    'empresas de energia solar': ['energia solar', 'solar', 'painel solar', 'paineis solares', 'painéis solares', 'fotovoltaico', 'fotovoltaica', 'placa solar', 'placas solares', 'usina solar', 'gerador solar', 'inversor solar', 'microgeracao', 'microgeração', 'energia fotovoltaica', 'instalacao solar', 'instalação solar', 'projeto solar'],
    'fachadas ventiladas': ['fachada ventilada', 'fachadas ventiladas', 'sistema de fachada', 'revestimento de fachada', 'fachada em ceramica', 'fachada em cerâmica', 'fachada em porcelanato', 'fachada em aluminio', 'fachada em alumínio', 'acm', 'painel acm', 'curtain wall', 'pele de vidro'],
    'drywall e gesso acartonado': ['drywall', 'gesso', 'gesso acartonado', 'forro de gesso', 'gesseiro', 'placa de gesso', 'rebaixamento', 'rebaixamento de gesso', 'sanca', 'moldura de gesso', 'gesso 3d', 'gesso liso', 'divisoria de drywall', 'divisória de drywall', 'forro drywall', 'parede de drywall', 'construcao a seco', 'construção a seco', 'gesso e drywall', 'aplicador de gesso', 'instalador de drywall'],
    // Fábricas de Cerveja: include "cervejaria" which is the most common name pattern
    'fábricas de cerveja artesanal': ['cervejaria', 'cervejarias', 'cervejaria artesanal', 'microcervejaria', 'brewery', 'brewpub', 'brew pub', 'fabrica de cerveja', 'fábrica de cerveja', 'cerveja artesanal', 'cervejaria independente', 'cerveja craft', 'craft beer', 'cervejaria local', 'producao de cerveja', 'produção de cerveja'],
    'fábricas de gelo': ['fabrica de gelo', 'fábrica de gelo', 'gelo industrial', 'industria de gelo', 'indústria de gelo', 'geleira', 'gelo em cubo', 'gelo em barra', 'gelo em escama', 'distribuidora de gelo', 'deposito de gelo', 'depósito de gelo', 'usina de gelo'],
    'lojas de instrumentos musicais': ['instrumento musical', 'instrumentos musicais', 'loja de musica', 'loja de música', 'loja de instrumentos', 'guitarra', 'violao', 'violão', 'piano', 'teclado musical', 'bateria musical', 'percussao', 'percussão', 'saxofone', 'flauta', 'casa de musica', 'casa de música', 'acessorios musicais', 'acessórios musicais'],
    'lojas de artesanato': ['artesanato', 'artesanatos', 'loja de artesanato', 'armarinho', 'aviamentos', 'armarinhos', 'artes manuais', 'handmade', 'trabalho manual', 'patchwork', 'croche', 'crochê', 'tricot', 'tricô', 'bordado', 'costura criativa', 'scrapbook', 'biscuit', 'arte em mdf'],
    // Artigos Religiosos: REMOVED — already mapped at line 879 with proper terms. DO NOT add "santo"/"santos" as single-word terms.
    'lojas de aquarismo': ['aquarismo', 'aquario', 'aquário', 'aquarios', 'aquários', 'loja de aquario', 'loja de aquários', 'peixe ornamental', 'peixes ornamentais', 'loja de peixes', 'pet aquatico', 'pet aquático', 'aquarista', 'loja de aquarismo', 'aquaterrario', 'aquaterrário'],
    'antiquários': ['antiquario', 'antiquário', 'antiquarios', 'antiquários', 'antiguidades', 'loja de antiguidades', 'moveis antigos', 'móveis antigos', 'antiguidade', 'brique', 'vintage', 'retro', 'retrô'],
    'brechós': ['brecho', 'brechó', 'brechos', 'brechós', 'loja de usados', 'roupas usadas', 'roupa usada', 'second hand', 'segunda mao', 'segunda mão', 'desapego', 'loja de desapego', 'bazar beneficente', 'thrift', 'thrift store', 'loja vintage', 'moda circular'],
    'loja de caça e pesca': ['caca e pesca', 'caça e pesca', 'loja de pesca', 'loja de camping', 'artigos de pesca', 'artigos de camping', 'equipamento de pesca', 'vara de pesca', 'molinete', 'carretilha', 'nautica', 'náutica', 'armas e municoes', 'armas e munições', 'armaria', 'tiro esportivo'],
    'estúdios de fotografia': ['estudio de fotografia', 'estúdio de fotografia', 'estudio fotografico', 'estúdio fotográfico', 'fotografo', 'fotógrafo', 'fotografia', 'foto estudio', 'foto estúdio', 'studio fotografico', 'studio fotográfico', 'foto e video', 'foto e vídeo', 'ensaio fotografico', 'ensaio fotográfico', 'book fotografico', 'book fotográfico'],
    'empresas de segurança eletrônica': ['seguranca eletronica', 'segurança eletrônica', 'alarme', 'alarmes', 'cftv', 'camera de seguranca', 'câmera de segurança', 'cameras de seguranca', 'câmeras de segurança', 'monitoramento', 'cerca eletrica', 'cerca elétrica', 'portao eletronico', 'portão eletrônico', 'controle de acesso', 'interfone', 'videoporteiro', 'vigilancia eletronica', 'vigilância eletrônica'],
    'empresas de manutenção industrial': ['manutencao industrial', 'manutenção industrial', 'manutencao de maquinas', 'manutenção de máquinas', 'manutencao de equipamentos', 'manutenção de equipamentos', 'manutencao mecanica', 'manutenção mecânica', 'manutencao preditiva', 'manutenção preditiva', 'manutencao preventiva', 'manutenção preventiva', 'servicos industriais', 'serviços industriais', 'montagem industrial', 'assistencia tecnica industrial', 'assistência técnica industrial'],
    'fábricas de pão de queijo': ['fabrica de pao de queijo', 'fábrica de pão de queijo', 'pao de queijo', 'pão de queijo', 'industria de pao de queijo', 'indústria de pão de queijo', 'pao de queijo congelado', 'pão de queijo congelado', 'fabricante de pao de queijo'],
    'fábricas de salgados congelados': ['fabrica de salgados', 'fábrica de salgados', 'salgados congelados', 'industria de salgados', 'indústria de salgados', 'salgaderia', 'fabrica de coxinha', 'fabricante de salgados', 'salgados industriais'],
  };

  let searchTerms = categoryTerms[term] || null;

  if (!searchTerms) {
    // Try masculine/feminine gender swap: distribuidoras↔distribuidores, etc.
    const genderSwaps: [RegExp, string][] = [
      [/distribuidoras/, 'distribuidores'],
      [/distribuidores/, 'distribuidoras'],
      [/fabricantes/, 'fabricante'],
      [/fabricante/, 'fabricantes'],
    ];
    for (const [pattern, replacement] of genderSwaps) {
      if (pattern.test(term)) {
        const swapped = term.replace(pattern, replacement);
        if (categoryTerms[swapped]) {
          searchTerms = categoryTerms[swapped];
          break;
        }
      }
    }
  }

  if (!searchTerms) {
    // Find the LONGEST matching key to prefer specific entries over generic ones
    // e.g. "distribuidoras de congelados" should match before "distribuidoras"
    let bestMatch: string | null = null;
    let bestLen = 0;
    for (const cat of Object.keys(categoryTerms)) {
      if ((term.includes(cat) || cat.includes(term)) && cat.length > bestLen) {
        bestMatch = cat;
        bestLen = cat.length;
      }
    }
    if (bestMatch) {
      searchTerms = categoryTerms[bestMatch];
    }
  }

  if (!searchTerms) {
    // Enhanced Smart fallback: generate rich terms from the segment name
    const baseTerms: string[] = [term];
    const normalizedTerm = term.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (normalizedTerm !== term) baseTerms.push(normalizedTerm);
    
    // Singular/plural variations
    if (term.endsWith('s') && term.length > 4) baseTerms.push(term.slice(0, -1));
    if (term.endsWith('es') && term.length > 5) baseTerms.push(term.slice(0, -2));
    if (term.endsWith('ões') || term.endsWith('oes')) baseTerms.push(term.replace(/ões$|oes$/, 'ão'));
    if (term.endsWith('ais') && term.length > 5) baseTerms.push(term.replace(/ais$/, 'al'));
    if (term.endsWith('ias') && term.length > 5) baseTerms.push(term.slice(0, -1)); // confeitarias -> confeitaria
    if (term.endsWith('ores') && term.length > 6) baseTerms.push(term.replace(/ores$/, 'or')); // distribuidores -> distribuidor
    if (term.endsWith('eiras') && term.length > 7) baseTerms.push(term.replace(/eiras$/, 'eira'));
    if (term.endsWith('ários') || term.endsWith('arios')) {
      baseTerms.push(term.replace(/ários$|arios$/, 'ário'));
      baseTerms.push(term.replace(/ários$|arios$/, 'ario'));
    }

    // Remove common prefixes to get the core term (expanded list)
    const prefixes = [
      /^lojas?\s+de\s+/, /^distribuidoras?\s+de\s+/, /^distribuidores?\s+de\s+/,
      /^indústrias?\s+de\s+/, /^industrias?\s+de\s+/,
      /^fábricas?\s+de\s+/, /^fabricas?\s+de\s+/, /^fabricantes?\s+de\s+/,
      /^empresas?\s+de\s+/, /^clínicas?\s+de\s+/, /^clinicas?\s+de\s+/,
      /^centros?\s+de\s+/, /^casas?\s+de\s+/, /^agências?\s+de\s+/, /^agencias?\s+de\s+/,
      /^escritórios?\s+de\s+/, /^escritorios?\s+de\s+/,
      /^estúdios?\s+de\s+/, /^estudios?\s+de\s+/,
      /^escolas?\s+de\s+/, /^escolinhas?\s+de\s+/,
      /^oficinas?\s+especializadas?\s+em\s+/,
      /^oficinas?\s+de\s+/,
      /^organizadores?\s+de\s+/,
      /^fornecedores?\s+de\s+/,
      /^revendas?\s+de\s+/, /^revendedores?\s+de\s+/,
      /^cooperativas?\s+de\s+/, /^criadores?\s+de\s+/,
      /^construtoras?\s+de\s+/, /^produtoras?\s+de\s+/,
      /^laboratórios?\s+de\s+/, /^laboratorios?\s+de\s+/,
      /^arenas?\s+de\s+/, /^quadras?\s+de\s+/,
      /^provedores?\s+de\s+/, /^plataformas?\s+de\s+/,
      /^cursos?\s+de\s+/, /^beneficiadoras?\s+de\s+/,
      /^usinas?\s+de\s+/, /^fazendas?\s+de\s+/,
    ];

    let coreExtracted = '';
    for (const prefix of prefixes) {
      const match = term.match(prefix);
      if (match) {
        const core = term.replace(prefix, '').trim();
        if (core.length >= 3) {
          coreExtracted = core;
          baseTerms.push(core);
          const normalizedCore = core.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          if (normalizedCore !== core) baseTerms.push(normalizedCore);
          // Also add singular of core
          if (core.endsWith('s') && core.length > 4) baseTerms.push(core.slice(0, -1));
          if (core.endsWith('es') && core.length > 5) baseTerms.push(core.slice(0, -2));
        }
        break;
      }
    }

    // For "indústrias de X" also add "fabrica de X" and vice versa
    if (term.includes('industria') || term.includes('indústria')) {
      const indMatch = term.match(/ind[uú]strias?\s+de\s+(.+)/);
      if (indMatch) {
        const product = indMatch[1].trim();
        baseTerms.push(`fabrica de ${product}`);
        baseTerms.push(`fabricante de ${product}`);
      }
    }
    if (term.includes('fabrica') || term.includes('fábrica')) {
      const fabMatch = term.match(/f[aá]bricas?\s+de\s+(.+)/);
      if (fabMatch) {
        const product = fabMatch[1].trim();
        baseTerms.push(`industria de ${product}`);
      }
    }

    // For "distribuidoras/distribuidores de X" also add atacadista/atacado
    if (term.includes('distribuidora') || term.includes('distribuidor') || term.includes('distribuidores')) {
      const distribMatch = term.match(/distribuidora?e?s?\s+de\s+(.+)/);
      if (distribMatch) {
        const product = distribMatch[1].trim();
        baseTerms.push(`atacadista de ${product}`);
        baseTerms.push(`atacado de ${product}`);
        baseTerms.push(`comercio atacadista de ${product}`);
        const normalizedProduct = product.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (normalizedProduct !== product) {
          baseTerms.push(`atacadista de ${normalizedProduct}`);
          baseTerms.push(`atacado de ${normalizedProduct}`);
        }
      }
    }

    // For "lojas de X" also add just the core product
    if (term.match(/^lojas?\s+de\s+/)) {
      const lojaMatch = term.match(/^lojas?\s+de\s+(.+)/);
      if (lojaMatch) {
        const product = lojaMatch[1].trim();
        baseTerms.push(`comercio de ${product}`);
        baseTerms.push(`venda de ${product}`);
      }
    }

    // For "empresas de X" also add "servico de X" and "servicos de X"
    if (term.match(/^empresas?\s+de\s+/)) {
      const empMatch = term.match(/^empresas?\s+de\s+(.+)/);
      if (empMatch) {
        const service = empMatch[1].trim();
        baseTerms.push(`servico de ${service}`);
        baseTerms.push(`servicos de ${service}`);
      }
    }

    // For "clínicas de X" also add "consultorio de X"
    if (term.match(/^cl[ií]nicas?\s+de\s+/)) {
      const clinMatch = term.match(/^cl[ií]nicas?\s+de\s+(.+)/);
      if (clinMatch) {
        const specialty = clinMatch[1].trim();
        baseTerms.push(`consultorio de ${specialty}`);
        baseTerms.push(specialty); // just the specialty name
      }
    }

    // For "oficinas especializadas em X" add brand/type variations
    if (term.match(/oficinas?\s+especializadas?\s+em\s+/)) {
      const ofMatch = term.match(/oficinas?\s+especializadas?\s+em\s+(.+)/);
      if (ofMatch) {
        const brand = ofMatch[1].trim();
        baseTerms.push(`oficina ${brand}`);
        baseTerms.push(`mecanica ${brand}`);
        baseTerms.push(brand);
      }
    }

    searchTerms = [...new Set(baseTerms)];
  }

  return applySegmentOverride(segment, searchTerms);
}

// ===== REGION PARSING =====
function parseRegion(region: string): { city: string | null; state: string | null; isStateOnly: boolean } {
  const stateAbbrevs = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
  const stateNameMap: { [key: string]: string } = {
    'acre':'AC','alagoas':'AL','amapa':'AP','amazonas':'AM','bahia':'BA','ceara':'CE',
    'distrito federal':'DF','espirito santo':'ES','goias':'GO','maranhao':'MA',
    'mato grosso':'MT','mato grosso do sul':'MS','minas gerais':'MG','para':'PA',
    'paraiba':'PB','parana':'PR','pernambuco':'PE','piaui':'PI','rio de janeiro':'RJ',
    'rio grande do norte':'RN','rio grande do sul':'RS','rondonia':'RO','roraima':'RR',
    'santa catarina':'SC','sao paulo':'SP','sergipe':'SE','tocantins':'TO'
  };

  const clean = region.trim();
  const parts = clean.split(/[,\-]+/).map(p => p.trim()).filter(p => p.length > 0);

  // Helper: clean city name by removing parenthesized content, trailing state abbreviations, and short garbage tokens
  const cleanCityName = (raw: string, detectedState: string | null): string => {
    let c = raw;
    // Remove parenthesized content like "(SP)", "(PR)"
    c = c.replace(/\s*\([^)]*\)\s*/g, ' ');
    // Normalize to uppercase for processing
    c = normalizeText(c);
    // Remove trailing state abbreviation if present (e.g. "CURITIBA PR" -> "CURITIBA")
    if (detectedState) {
      const statePattern = new RegExp(`\\s+${detectedState}\\s*$`, 'i');
      c = c.replace(statePattern, '');
    }
    // Also try removing any trailing 2-letter state abbreviation
    for (const abbr of stateAbbrevs) {
      const trailingPattern = new RegExp(`\\s+${abbr}\\s*$`);
      if (trailingPattern.test(c)) {
        c = c.replace(trailingPattern, '');
        break;
      }
    }
    // Remove short garbage tokens (1-2 char tokens that aren't part of known city names like "DO", "DE", "DA", "DO", "DOS", "DAS")
    const keepWords = new Set(['DO', 'DA', 'DE', 'DOS', 'DAS', 'DES', 'DEL', 'EM', 'NO', 'NA', 'NOS', 'NAS', 'E']);
    const words = c.split(/\s+/).filter(w => w.length > 2 || keepWords.has(w));
    c = words.join(' ').trim();
    return c;
  };

  if (parts.length >= 2) {
    const cityRaw = parts[0];
    const stateRaw = parts[parts.length - 1].toUpperCase().trim();
    const normalizedState = normalizeText(stateRaw);

    let state: string | null = null;
    if (stateAbbrevs.includes(normalizedState)) {
      state = normalizedState;
    } else {
      const normalizedLower = stateRaw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      state = stateNameMap[normalizedLower] || null;
    }

    // Fix: "RS, RS" / "SP, SP" — user duplicou o estado. Trata como state-only.
    const cityNorm = normalizeText(cityRaw);
    if (state && (cityNorm === state || (stateAbbrevs.includes(cityNorm)))) {
      return { city: null, state, isStateOnly: true };
    }

    const city = cleanCityName(cityRaw, state);
    return { city: city || cityNorm, state, isStateOnly: false };
  }


  // Single value — but first check if it contains a trailing state abbreviation or name separated by space
  // e.g. "Joinvile SC", "São Paulo SP", "Blumenau Santa Catarina"
  const single = clean;
  const singleNorm = normalizeText(single);
  const singleLower = single.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  if (stateAbbrevs.includes(singleNorm)) {
    return { city: null, state: singleNorm, isStateOnly: true };
  }
  if (stateNameMap[singleLower]) {
    return { city: null, state: stateNameMap[singleLower], isStateOnly: true };
  }

  // Check for trailing state abbreviation in space-separated input: "Joinvile SC" → city=JOINVILE, state=SC
  const spaceWords = singleNorm.split(/\s+/);
  if (spaceWords.length >= 2) {
    const lastWord = spaceWords[spaceWords.length - 1];
    if (stateAbbrevs.includes(lastWord)) {
      const cityPart = spaceWords.slice(0, -1).join(' ');
      const city = cleanCityName(cityPart, lastWord) || cityPart;
      return { city, state: lastWord, isStateOnly: false };
    }
    // Check for trailing full state name: "Blumenau Santa Catarina"
    // Try 1-word, 2-word, 3-word suffixes
    for (let suffixLen = 1; suffixLen <= Math.min(3, spaceWords.length - 1); suffixLen++) {
      const suffixWords = spaceWords.slice(-suffixLen).join(' ').toLowerCase();
      const suffixNorm = suffixWords.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (stateNameMap[suffixNorm]) {
        const detectedState = stateNameMap[suffixNorm];
        const cityPart = spaceWords.slice(0, -suffixLen).join(' ');
        const city = cleanCityName(cityPart, detectedState) || cityPart;
        return { city, state: detectedState, isStateOnly: false };
      }
    }
  }

  // Assume it's a city
  return { city: singleNorm, state: null, isStateOnly: false };
}

// ===== CITY AUTO-CORRECT =====
// Corrige automaticamente o nome da cidade comparando com as cidades reais
// presentes no banco para o estado informado. Usa unaccent + similarity (trigram).
// ===== CITY ALIAS MAP =====
// Maps common abbreviations, misspellings, and concatenated city names to their correct DB names.
// Also handles regions that should trigger state-wide search (returns null city).
// ===== METRO REGIONS =====
// Permite buscar "Grande Porto Alegre" e afins em uma única pesquisa.
const METRO_REGIONS: { [key: string]: { state: string; cities: string[] } } = {
  'GRANDE PORTO ALEGRE': {
    state: 'RS',
    cities: ['PORTO ALEGRE', 'CANOAS', 'NOVO HAMBURGO', 'SAO LEOPOLDO', 'GRAVATAI', 'CACHOEIRINHA', 'ESTEIO', 'SAPUCAIA DO SUL', 'GUAIBA', 'VIAMAO'],
  },
};
METRO_REGIONS['GRANDE POA'] = METRO_REGIONS['GRANDE PORTO ALEGRE'];
METRO_REGIONS['GRANDE PORTO ALEGRE RS'] = METRO_REGIONS['GRANDE PORTO ALEGRE'];
METRO_REGIONS['REGIAO METROPOLITANA DE PORTO ALEGRE'] = METRO_REGIONS['GRANDE PORTO ALEGRE'];
METRO_REGIONS['REGIAO METROPOLITANA DE PORTO ALEGRE RS'] = METRO_REGIONS['GRANDE PORTO ALEGRE'];

const CITY_ALIASES: { [state: string]: { [alias: string]: string | null } } = {
  'RS': {
    'CAXIAS': 'CAXIAS DO SUL',
    'NOVO HAMBURGO': 'NOVO HAMBURGO',
    'SAO LEOPOLDO': 'SAO LEOPOLDO',
    'PORTOALEGRE': 'PORTO ALEGRE',
    'VALE DO SINOS': null, // region
    'VALE DOS SINOS': null,
    'SERRA GAUCHA': null,
    'SERRA GAÚCHA': null,
    'REGIAO METROPOLITANA DE PORTO ALEGRE': null,
    'LITORAL NORTE RS': null,
    'LITORAL GAUCHO': null,
  },
  'SP': {
    'SAOPAULO': 'SAO PAULO',
    'SAO PAULO CAPITAL': 'SAO PAULO',
    'SP CAPITAL': 'SAO PAULO',
    'SAOJOSEDOSCAMPOS': 'SAO JOSE DOS CAMPOS',
    'SAOBERNARDODOCAMPO': 'SAO BERNARDO DO CAMPO',
    'RIBEIRAOPRETO': 'RIBEIRAO PRETO',
    'SAOJOSEDORIOPRETO': 'SAO JOSE DO RIO PRETO',
    'SAOCARLOS': 'SAO CARLOS',
    'SAOVICENTE': 'SAO VICENTE',
    'PRAIAGRANDE': 'PRAIA GRANDE',
    'ABC': null,
    'ABC PAULISTA': null,
    'GRANDE SAO PAULO': null,
    'GRANDE SP': null,
    'BAIXADA SANTISTA': null,
    'VALE DO PARAIBA': null,
    'ALTA PAULISTA': null,
    'ALTA MOGIANA': null,
    'REGIAO DE CAMPINAS': null,
    'REGIAO DE SOROCABA': null,
    'REGIAO DE RIBEIRAO PRETO': null,
    'REGIAO METROPOLITANA DE SAO PAULO': null,
  },
  'MG': {
    'TRIANGULO MINEIRO': null,
    'BELOHORIZONTE': 'BELO HORIZONTE',
    'BH': 'BELO HORIZONTE',
    'JUIZDEFORA': 'JUIZ DE FORA',
    'GRANDE BH': null,
    'REGIAO METROPOLITANA DE BH': null,
    'REGIAO METROPOLITANA DE BELO HORIZONTE': null,
    'ZONA DA MATA MINEIRA': null,
    'ZONA DA MATA': null,
    'SUL DE MINAS': null,
    'NORTE DE MINAS': null,
    'ALTO PARANAIBA': null,
  },
  'RJ': {
    'RIODEJANEIRO': 'RIO DE JANEIRO',
    'RIO': 'RIO DE JANEIRO',
    'NITEROI': 'NITEROI',
    'BAIXADA FLUMINENSE': null,
    'GRANDE RIO': null,
    'REGIAO SERRANA': null,
    'REGIAO DOS LAGOS': null,
    'COSTA VERDE': null,
  },
  'BA': {
    'SALVADOR': 'SALVADOR',
    'FEIRDESANTANA': 'FEIRA DE SANTANA',
    'FEIRADESENTANA': 'FEIRA DE SANTANA',
    'FEIRA': 'FEIRA DE SANTANA',
    'RECÔNCAVO BAIANO': null,
    'RECONCAVO BAIANO': null,
  },
  'PR': {
    'CURITIBA': 'CURITIBA',
    'LONDRINA': 'LONDRINA',
    'FOZDEIGUACU': 'FOZ DO IGUACU',
    'FOZ': 'FOZ DO IGUACU',
    'SAOJOSEDOSPINHAIS': 'SAO JOSE DOS PINHAIS',
    'PONTAGROSSA': 'PONTA GROSSA',
    'REGIAO METROPOLITANA DE CURITIBA': null,
    'NORTE DO PARANA': null,
  },
  'SC': {
    'FLORIANOPOLIS': 'FLORIANOPOLIS',
    'FLORIPA': 'FLORIANOPOLIS',
    'VALE DO ITAJAI': null,
    'NORTE CATARINENSE': null,
  },
  'PE': {
    'RECIFE': 'RECIFE',
    'REGIAO METROPOLITANA DE RECIFE': null,
  },
  'CE': {
    'FORTALEZA': 'FORTALEZA',
    'REGIAO METROPOLITANA DE FORTALEZA': null,
  },
  'GO': {
    'GOIANIA': 'GOIANIA',
    'ENTORNO DO DF': null,
  },
  'DF': {
    'BRASILIA': 'BRASILIA',
    'ENTORNO DE BRASILIA': null,
  },
  'PA': {
    'BELEM': 'BELEM',
  },
  'AM': {
    'MANAUS': 'MANAUS',
  },
  'MT': {
    'TRIANGULO MINEIRO': null, // some users confuse states
    'CUIABA': 'CUIABA',
  },
  'MS': {
    'CAMPOGRANDE': 'CAMPO GRANDE',
  },
  'MA': {
    'SAOLUIS': 'SAO LUIS',
    'SAO LUIZ': 'SAO LUIS',
  },
};

async function resolveCityName(
  client: any,
  cityInput: string | null,
  state: string | null
): Promise<string | null> {
  if (!cityInput || !state) return cityInput;

  const inputNorm = normalizeText(cityInput);

  // 0) Check city alias map first (handles concatenated names, abbreviations, regions)
  const stateAliases = CITY_ALIASES[state];
  if (stateAliases && inputNorm in stateAliases) {
    const mapped = stateAliases[inputNorm];
    if (mapped === null) {
      console.log(`🗺️ "${inputNorm}" is a region, not a city — switching to state-wide search`);
      return null; // null means search the whole state
    }
    if (mapped !== inputNorm) {
      console.log(`🗺️ City alias: "${inputNorm}" → "${mapped}"`);
      return mapped;
    }
  }

  // 0.5) Generic concatenated city name detection
  // If the input has no spaces and is long (>8 chars), try to split it into words
  // by matching against known city names in the state
  const inputHasNoSpaces = !inputNorm.includes(' ') && inputNorm.length > 8;

  // 1) Match exato — já tá certo
  const { data: exact } = await client
    .from('companies')
    .select('cidade')
    .eq('estado', state)
    .eq('cidade', inputNorm)
    .limit(1);
  if (exact && exact.length > 0) return inputNorm;

  // 1.5) If input has no spaces and no exact match, try ILIKE with wildcards inserted
  if (inputHasNoSpaces) {
    // Try common split patterns: "SAOPAULO" → "SAO PAULO", "RIBEIRAOPRETO" → "RIBEIRAO PRETO"
    // Build a pattern with optional spaces between each char cluster
    const likePattern = inputNorm.split('').join('%');
    const { data: concatMatch } = await client
      .from('companies')
      .select('cidade')
      .eq('estado', state)
      .not('cidade', 'is', null)
      .ilike('cidade', likePattern)
      .limit(10);
    if (concatMatch && concatMatch.length > 0) {
      const uniqueMatches = Array.from(new Set(concatMatch.map((c: any) => c.cidade).filter(Boolean)));
      // Pick the one whose characters (without spaces) most closely match input
      const bestConcat = uniqueMatches.find((c: any) => (c as string).replace(/\s+/g, '') === inputNorm);
      if (bestConcat) {
        console.log(`🔤 Concatenated city fixed: "${inputNorm}" → "${bestConcat}"`);
        return bestConcat as string;
      }
      // If no exact char match, take the shortest candidate
      uniqueMatches.sort((a: any, b: any) => (a as string).length - (b as string).length);
      console.log(`🔤 Concatenated city best guess: "${inputNorm}" → "${uniqueMatches[0]}"`);
      return uniqueMatches[0] as string;
    }
  }

  // 2) Major Brazilian cities hardcoded for instant fuzzy matching (no DB query needed)
  const MAJOR_CITIES: { [s: string]: string[] } = {
    'SP': ['SAO PAULO','CAMPINAS','GUARULHOS','SAO BERNARDO DO CAMPO','SANTO ANDRE','SAO JOSE DOS CAMPOS','OSASCO','RIBEIRAO PRETO','SOROCABA','SANTOS','SAO JOSE DO RIO PRETO','MOGI DAS CRUZES','PIRACICABA','JUNDIAI','BAURU','MAUA','CARAPICUIBA','ITAQUAQUECETUBA','DIADEMA','FRANCA','PRAIA GRANDE','LIMEIRA','SUZANO','TABOAO DA SERRA','TAUBATE','MARILIA','PRESIDENTE PRUDENTE','SAO CARLOS','INDAIATUBA','AMERICANA','COTIA','ARARAQUARA','BARUERI','JACEREI','HORTOLANDIA','ARACATUBA','FERRAZ DE VASCONCELOS','SAO CAETANO DO SUL','ITAPEVI','BRAGANCA PAULISTA','BOTUCATU','ATIBAIA','FRANCISCO MORATO','EMBU DAS ARTES','SUMARE','ITANHAEM','SERTAOZINHO','VOTORANTIM','TATUI','VALINHOS','GUARUJA','CUBATAO','SAO VICENTE','ITU','SALTO','MOGI GUACU','MOGI MIRIM','JABOTICABAL','CATANDUVA','BIRIGUI','LINS','AVARE','CARAGUATATUBA','UBATUBA','SAO SEBASTIAO','REGISTRO','OURINHOS','ASSIS','ITAPETININGA','LEME','BEBEDOURO','PENAPOLIS'],
    'RJ': ['RIO DE JANEIRO','SAO GONCALO','DUQUE DE CAXIAS','NOVA IGUACU','NITEROI','BELFORD ROXO','SAO JOAO DE MERITI','CAMPOS DOS GOYTACAZES','PETROPOLIS','VOLTA REDONDA','MACAE','CABO FRIO','NOVA FRIBURGO','BARRA MANSA','ANGRA DOS REIS','MESQUITA','TERESOPOLIS','NILOPOLIS','QUEIMADOS','ITAGUAI','MAGE','ITABORAI','ARARUAMA','RESENDE','MARICA','BUZIOS','SAQUAREMA'],
    'MG': ['BELO HORIZONTE','UBERLANDIA','CONTAGEM','JUIZ DE FORA','BETIM','MONTES CLAROS','RIBEIRAO DAS NEVES','UBERABA','GOVERNADOR VALADARES','IPATINGA','SETE LAGOAS','DIVINOPOLIS','SANTA LUZIA','IBIRITE','POCOS DE CALDAS','PATOS DE MINAS','TEOFILO OTONI','BARBACENA','SABARA','VARGINHA','CONSELHEIRO LAFAIETE','ARAGUARI','PASSOS','ITABIRA','POUSO ALEGRE','LAVRAS','MURIAE','ALFENAS','ITAJUBA','UBA','OURO PRETO','SAO JOAO DEL REI'],
    'RS': ['PORTO ALEGRE','CAXIAS DO SUL','PELOTAS','CANOAS','SANTA MARIA','GRAVATAI','VIAMAO','NOVO HAMBURGO','SAO LEOPOLDO','RIO GRANDE','ALVORADA','PASSO FUNDO','SAPUCAIA DO SUL','URUGUAIANA','SANTA CRUZ DO SUL','CACHOEIRINHA','BAGE','BENTO GONCALVES','ERECHIM','GUAIBA','CACHOEIRA DO SUL','SAPIRANGA','LAJEADO','IJUI','ALEGRETE','ESTEIO','SANTANA DO LIVRAMENTO','FARROUPILHA','TORRES','TRAMANDAI','CAPAO DA CANOA','OSORIO'],
    'PR': ['CURITIBA','LONDRINA','MARINGA','PONTA GROSSA','CASCAVEL','SAO JOSE DOS PINHAIS','FOZ DO IGUACU','COLOMBO','GUARAPUAVA','PARANAGUA','ARAUCARIA','TOLEDO','APUCARANA','PINHAIS','CAMPO LARGO','ARAPONGAS','ALMIRANTE TAMANDARE','UMUARAMA','PIRAQUARA','CAMBE','CAMPO MOURAO','FAZENDA RIO GRANDE','FRANCISCO BELTRAO','PATO BRANCO','CIANORTE','PARANAVAÍ','PARANAVAI'],
    'SC': ['JOINVILLE','FLORIANOPOLIS','BLUMENAU','SAO JOSE','CHAPECO','CRICIUMA','ITAJAI','JARAGUA DO SUL','LAGES','PALHOCA','BRUSQUE','TUBARAO','CAMBORIU','BALNEARIO CAMBORIU','SAO BENTO DO SUL','CONCORDIA','BIGUACU','NAVEGANTES','RIO DO SUL','CANOINHAS','ARARANGUA','GASPAR','INDAIAL','MAFRA','TIJUCAS','IMBITUBA','PENHA','BARRA VELHA','JOACABA','CURITIBANOS'],
    'BA': ['SALVADOR','FEIRA DE SANTANA','VITORIA DA CONQUISTA','CAMACARI','ITABUNA','JUAZEIRO','LAURO DE FREITAS','ILHEUS','JEQUIE','TEIXEIRA DE FREITAS','ALAGOINHAS','BARREIRAS','PORTO SEGURO','SIMOES FILHO','PAULO AFONSO','EUNAPOLIS','LUIS EDUARDO MAGALHAES'],
    'PE': ['RECIFE','JABOATAO DOS GUARARAPES','OLINDA','CARUARU','PAULISTA','PETROLINA','CABO DE SANTO AGOSTINHO','CAMARAGIBE','GARANHUNS','VITORIA DE SANTO ANTAO','IGARASSU','SERRA TALHADA'],
    'CE': ['FORTALEZA','CAUCAIA','JUAZEIRO DO NORTE','MARACANAU','SOBRAL','CRATO','ITAPIPOCA','MARANGUAPE','IGUATU','QUIXADA','AQUIRAZ'],
    'PA': ['BELEM','ANANINDEUA','SANTAREM','MARABA','CASTANHAL','PARAUAPEBAS','ABAETETUBA','TUCURUI','ALTAMIRA','BARCARENA'],
    'MA': ['SAO LUIS','IMPERATRIZ','SAO JOSE DE RIBAMAR','TIMON','CAXIAS','CODO','PACO DO LUMIAR','ACAILANDIA','BACABAL','BALSAS'],
    'GO': ['GOIANIA','APARECIDA DE GOIANIA','ANAPOLIS','RIO VERDE','LUZIANIA','AGUAS LINDAS DE GOIAS','TRINDADE','FORMOSA','VALPARAISO DE GOIAS','SENADOR CANEDO','CALDAS NOVAS','ITUMBIARA','JATAI','CATALAO'],
    'AM': ['MANAUS','PARINTINS','ITACOATIARA','MANACAPURU','COARI','TEFE','TABATINGA'],
    'ES': ['VITORIA','VILA VELHA','SERRA','CARIACICA','CACHOEIRO DE ITAPEMIRIM','LINHARES','SAO MATEUS','GUARAPARI','COLATINA','ARACRUZ','VIANA'],
    'PB': ['JOAO PESSOA','CAMPINA GRANDE','SANTA RITA','PATOS','BAYEUX','CABEDELO','SOUSA','CAJAZEIRAS'],
    'RN': ['NATAL','MOSSORO','PARNAMIRIM','SAO GONCALO DO AMARANTE','MACAIBA','CEARA MIRIM','CAICO'],
    'PI': ['TERESINA','PARNAIBA','PICOS','PIRIPIRI','FLORIANO','CAMPO MAIOR'],
    'AL': ['MACEIO','ARAPIRACA','RIO LARGO','PALMEIRA DOS INDIOS','PENEDO','MARECHAL DEODORO'],
    'SE': ['ARACAJU','NOSSA SENHORA DO SOCORRO','LAGARTO','ITABAIANA','SAO CRISTOVAO','ESTANCIA'],
    'MT': ['CUIABA','VARZEA GRANDE','RONDONOPOLIS','SINOP','TANGARA DA SERRA','CACERES','SORRISO','LUCAS DO RIO VERDE','PRIMAVERA DO LESTE'],
    'MS': ['CAMPO GRANDE','DOURADOS','TRES LAGOAS','CORUMBA','PONTA PORA','NAVIRAI','NOVA ANDRADINA'],
    'DF': ['BRASILIA'],
    'TO': ['PALMAS','ARAGUAINA','GURUPI','PORTO NACIONAL'],
    'RO': ['PORTO VELHO','JI-PARANA','ARIQUEMES','VILHENA','CACOAL'],
    'AC': ['RIO BRANCO','CRUZEIRO DO SUL','SENA MADUREIRA'],
    'AP': ['MACAPA','SANTANA','LARANJAL DO JARI'],
    'RR': ['BOA VISTA','RORAINOPOLIS'],
  };

  // Start with major cities, then supplement with a targeted DB query
  let unique: string[] = [...(MAJOR_CITIES[state] || [])];
  
  // Also do a DB query with narrow prefix to catch smaller cities not in the hardcoded list.
  // Use 2-char prefix to tolerate typos in the 3rd/4th letter (e.g. "casemiro" → "CASIMIRO DE ABREU").
  // Use get_distinct_cities RPC to avoid the row-limit issue where big cities (CANOAS, CAXIAS)
  // fill the limit before smaller ones (CANGUCU) are reached.
  const inputPrefix = inputNorm.length >= 2 ? inputNorm.substring(0, 2) : inputNorm;
  try {
    const { data: dbCities } = await client.rpc('get_distinct_cities', {
      p_state: state,
      p_prefix: inputPrefix,
    });
    if (dbCities) {
      const existing = new Set(unique);
      for (const c of dbCities) {
        if (c.cidade && !existing.has(c.cidade)) {
          unique.push(c.cidade);
          existing.add(c.cidade);
        }
      }
    }
  } catch (_e) { /* ignore timeout */ }
  
  if (unique.length === 0) {
    console.log(`🔤 resolveCityName: no candidates for "${inputNorm}" in ${state}`);
    return inputNorm;
  }
  
  console.log(`🔤 resolveCityName: ${unique.length} candidate cities for "${inputNorm}"`);

  // Similaridade simples (Dice) entre bigrams — funciona offline sem RPC
  const bigrams = (s: string): Set<string> => {
    const set = new Set<string>();
    const t = s.replace(/\s+/g, '');
    for (let i = 0; i < t.length - 1; i++) set.add(t.substring(i, i + 2));
    return set;
  };
  const dice = (a: string, b: string): number => {
    const A = bigrams(a), B = bigrams(b);
    if (A.size === 0 || B.size === 0) return 0;
    let inter = 0;
    A.forEach(x => { if (B.has(x)) inter++; });
    return (2 * inter) / (A.size + B.size);
  };

  // Also check if input is a substring of a candidate (handles "CAXIAS" → "CAXIAS DO SUL")
  let best = inputNorm;
  let bestScore = 0;
  for (const c of unique) {
    const cStr = c as string;
    // Bonus: if the candidate starts with the input, give a high score
    if (cStr.startsWith(inputNorm) && cStr !== inputNorm) {
      const substringScore = inputNorm.length / cStr.length + 0.3; // e.g. CAXIAS/CAXIAS DO SUL = 0.46 + 0.3 = 0.76
      if (substringScore > bestScore) {
        bestScore = substringScore;
        best = cStr;
      }
    }
    const score = dice(inputNorm, cStr);
    if (score > bestScore) {
      bestScore = score;
      best = cStr;
    }
  }

  // Aceita se similaridade >= 0.6 (tolera erros de digitação típicos)
  if (bestScore >= 0.6 && best !== inputNorm) {
    console.log(`🔤 City auto-correct: "${inputNorm}" → "${best}" (similarity: ${bestScore.toFixed(2)})`);
    return best;
  }
  console.log(`🔤 resolveCityName: no good match for "${inputNorm}" — bestScore=${bestScore.toFixed(2)}, best="${best}"`);
  return inputNorm;
}

// ===== MATCH SCORING =====
function calculateMatchScore(company: any): number {
  let score = 50;
  if (company.email && company.email.trim() !== '') score += 10;
  if (company.telefone_2 && isPhoneValid(company.telefone_2)) score += 5;
  if (company.nome_fantasia && company.nome_fantasia.trim() !== '') score += 10;
  if (company.capital_social && company.capital_social > 0) {
    if (company.capital_social >= 100000) score += 15;
    else if (company.capital_social >= 50000) score += 10;
    else if (company.capital_social >= 10000) score += 5;
  }
  if (company.porte === 'EMPRESA DE PEQUENO PORTE') score += 5;
  if (company.porte === 'DEMAIS') score += 10;
  if (company.nome_socio && company.nome_socio.trim() !== '') score += 5;
  return Math.min(score, 100);
}

function formatTimeSinceOpening(dataAbertura: string | null): string {
  if (!dataAbertura) return '';
  try {
    const opened = new Date(dataAbertura);
    if (isNaN(opened.getTime())) return '';
    const now = new Date();
    const diffMs = now.getTime() - opened.getTime();
    const totalMonths = Math.floor(diffMs / (1000 * 60 * 60 * 24 * 30.44));
    if (totalMonths < 1) return 'Menos de 1 mês';
    if (totalMonths < 12) return `${totalMonths} ${totalMonths === 1 ? 'mês' : 'meses'}`;
    const years = Math.floor(totalMonths / 12);
    const months = totalMonths % 12;
    if (months === 0) return `${years} ${years === 1 ? 'ano' : 'anos'}`;
    return `${years} ${years === 1 ? 'ano' : 'anos'} e ${months} ${months === 1 ? 'mês' : 'meses'}`;
  } catch { return ''; }
}

function estimateCompanySize(company: any): { employeeCount: string; companySize: string; revenue: string } {
  const porte = (company.porte || '').toUpperCase();
  const capital = company.capital_social || 0;
  
  if (porte.includes('DEMAIS') || capital >= 1000000) {
    return { employeeCount: '50-200', companySize: 'Grande', revenue: 'R$ 5M+' };
  }
  if (porte.includes('PEQUENO PORTE') || capital >= 100000) {
    return { employeeCount: '10-49', companySize: 'Médio', revenue: 'R$ 500K-5M' };
  }
  return { employeeCount: '1-9', companySize: 'Pequeno', revenue: 'R$ 50K-500K' };
}

function generateReasons(company: any, category: string, matchScore: number): string[] {
  const reasons: string[] = [];

  
  if (company.email) reasons.push('Possui e-mail de contato');
  if (company.telefone_2 && isPhoneValid(company.telefone_2)) reasons.push('Possui múltiplos telefones');
  if (company.nome_socio) reasons.push(`Sócio: ${company.nome_socio}`);
  if (company.data_abertura) reasons.push(`Aberta em ${company.data_abertura}`);
  if (company.capital_social && company.capital_social >= 50000) reasons.push('Capital social significativo');
  return reasons;
}

// ===== DB CACHE =====
function generateDbCacheKey(segment: string, region: string): string {
  // Normalize and SORT segments so order doesn't matter for cache hits
  const segments = segment.split(',').map(s => 
    s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim()
  ).filter(s => s.length > 0).sort();
  const s = segments.join(',');
  const r = region.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  return `local|${s}|${r}`;
}

// ===== MAIN HANDLER =====
serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  // Time guard: track when we started so we can bail before Supabase kills us
  const FUNCTION_START = Date.now();
  const MAX_EXECUTION_MS = 395_000; // 395s safety margin (Supabase Pro hard limit ~400s)
  const SOFT_TIMEOUT_MS = 40_000; // 40s — return partial results well before CPU limit is hit
  const isNearTimeout = () => (Date.now() - FUNCTION_START) > MAX_EXECUTION_MS;
  const isNearSoftTimeout = () => (Date.now() - FUNCTION_START) > SOFT_TIMEOUT_MS;

  // Variables shared with catch block so we can record failed searches too
  let earlyLogId: string | null = null;
  let earlyAdminClient: any = null;
  let earlyUserId: string | null = null;
  let earlyUserEmail: string | null = null;
  let earlySearchConfig: any = null;

  try {
    const { segment, region, businessType, whatsappOnly, receitaFederalOnly, isTrial, neighborhood, zone, cnaes: cnaesInput, nationwide: nationwideInput } = await req.json();
    const nationwide = !!nationwideInput;
    console.log('🔍 LOCAL DB SEARCH v1 - Input:', { segment, region, nationwide, businessType, whatsappOnly, receitaFederalOnly, isTrial: !!isTrial, cnaesCount: Array.isArray(cnaesInput) ? cnaesInput.length : 0 });

    const cnaesList: string[] = Array.isArray(cnaesInput)
      ? cnaesInput.map((c: any) => String(c).replace(/\D/g, '')).filter((c: string) => c.length === 7)
      : [];
    const hasCnaeSearch = cnaesList.length > 0;

    if ((!segment && !hasCnaeSearch) || (!region && !nationwide)) {
      return new Response(JSON.stringify({ error: 'Informe segmento ou CNAE, e região (ou marque busca nacional).' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }


    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const adminClient = createClient(supabaseUrl, supabaseServiceKey);
    earlyAdminClient = adminClient;

    // Carrega overrides editáveis de segmentos (admin pode adicionar/remover termos)
    SEGMENT_OVERRIDES = new Map();
    try {
      const { data: ovRows } = await adminClient.from("segment_overrides").select("segment_key, added_terms, removed_terms");
      for (const r of (ovRows || [])) SEGMENT_OVERRIDES.set(r.segment_key, r as OverrideRow);
      if (SEGMENT_OVERRIDES.size) console.log(`🧩 ${SEGMENT_OVERRIDES.size} segment overrides loaded`);
    } catch (e) { console.warn("overrides load failed:", (e as Error).message); }


    // ===== EARLY LOG: register the search BEFORE doing heavy work =====
    // Garante que toda tentativa de busca fique registrada, mesmo que dê timeout/erro.
    try {
      const authHeader = req.headers.get('authorization');
      if (authHeader) {
        const supabaseAuth = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") || "", {
          global: { headers: { Authorization: authHeader } }
        });
        const { data: { user } } = await supabaseAuth.auth.getUser();
        if (user) {
          earlyUserId = user.id;
          earlyUserEmail = user.email || '';
        }
      }
    } catch (_e) { /* ignore auth errors at this stage */ }

    earlySearchConfig = {
      segment,
      region: (region || '').trim(),
      zone: validSaoPauloZone(zone) ? zone : '',
      businessType: businessType || 'all',
      whatsappOnly: !!whatsappOnly,
      receitaFederalOnly: !!receitaFederalOnly,
      isTrial: !!isTrial,
      nationwide,
      cnaesCount: cnaesList.length,
      status: 'started',
    };

    if (earlyUserId) {
      try {
        const { data: logRow } = await adminClient.from("search_logs").insert({
          user_id: earlyUserId,
          user_email: earlyUserEmail || '',
          search_type: 'leads',
          search_config: earlySearchConfig,
          results_count: -1, // -1 = ainda em execução
          results: [],
        }).select('id').single();
        if (logRow?.id) earlyLogId = logRow.id;
      } catch (e) {
        console.error("⚠️ Early search log error:", e instanceof Error ? e.message : String(e));
      }
    }

    // ===== WATCHDOG: marca log como timeout se o worker for morto por CPU/wall-time =====
    // Fire antes do limite real para evitar histórico preso em results_count=-1.
    if (earlyLogId) {
      const watchdogLogId = earlyLogId;
      const watchdogCfg = earlySearchConfig;
      const watchdogPromise = new Promise<void>((resolve) => {
        setTimeout(async () => {
          try {
            await adminClient.from("search_logs")
              .update({
                search_config: { ...(watchdogCfg || {}), status: 'timeout', timedOut: true },
                results_count: 0,
              })
              .eq('id', watchdogLogId)
              .eq('results_count', -1);
          } catch (_e) { /* ignore */ }
          resolve();
        }, 120_000);
      });
      // @ts-ignore Deno edge runtime
      try { (globalThis as any).EdgeRuntime?.waitUntil?.(watchdogPromise); } catch (_e) {}
    }

    const dbCacheKey = generateDbCacheKey(segment, nationwide ? 'BR_ALL' : (region || '').trim());
    const bizType = businessType || 'all';
    const filterWhatsappOnly = whatsappOnly || false;

    // ===== PARSE REGION =====
    let city: string | null = null;
    let state: string | null = null;
    let isStateOnly = false;
    if (nationwide) {
      console.log('🇧🇷 NATIONWIDE search — bypassing region parsing');
      isStateOnly = true; // tratamos como busca ampla para limites/caps
    } else {
      const parsed = parseRegion((region || '').trim());
      city = parsed.city; state = parsed.state; isStateOnly = parsed.isStateOnly;
    }
    console.log(`📍 Parsed region: city=${city}, state=${state}, isStateOnly=${isStateOnly}, nationwide=${nationwide}`);
    const activeZone = !nationwide && isSaoPauloCity(city || '', state || '') && validSaoPauloZone(zone) ? zone : null;
    if (activeZone) { city = 'SAO PAULO'; state = 'SP'; isStateOnly = false; }
    const passesZone = (company: any) => !activeZone || matchesSaoPauloZone(company, activeZone);

    // ===== METRO REGIONS (ex: "Grande Porto Alegre") =====
    // Busca em várias cidades de uma vez: roda no estado e filtra pelas cidades da região.
    let metroCities: string[] | null = null;
    if (!nationwide) {
      const regionNorm = normalizeText((region || '').replace(/[,\-\/]+/g, ' ').trim()).toUpperCase().replace(/\s+/g, ' ');
      const cityNorm = city ? normalizeText(city).toUpperCase().replace(/\s+/g, ' ') : '';
      const metro = resolveLitoralSul(city, state) || METRO_REGIONS[regionNorm] || METRO_REGIONS[cityNorm];
      if (metro) {
        metroCities = metro.cities;
        state = metro.state;
        city = null;
        isStateOnly = true;
        console.log(`🌆 Região metropolitana detectada (${metro.state}): ${metro.cities.length} cidades`);
      }
    }
    const metroSet = metroCities ? new Set(metroCities.map(c => normalizeText(c).toUpperCase())) : null;
    const matchesMetro = (c: any): boolean => {
      if (!metroSet) return true;
      return metroSet.has(normalizeText((c?.cidade || '').toString()).toUpperCase());
    };

    // ===== CITY AUTO-CORRECT (corrige erros de digitação) =====
    const originalCity: string | null = city;
    let correctedCity: string | null = null;
    // Sentinelas de "sem filtro" enviadas pela UI — NUNCA devem virar filtro de bairro
    const NEIGHBORHOOD_ALL = new Set(['todos', 'todas', 'todos os bairros', 'todas as regioes', 'todas as regiões', 'all', 'qualquer', 'qualquer bairro', 'nenhum', 'none', '-', 'null', 'undefined']);
    const rawNeighborhood = (neighborhood && typeof neighborhood === 'string') ? neighborhood.trim() : '';
    const rawNeighborhoodNorm = normalizeText(rawNeighborhood).toLowerCase().replace(/\s+/g, ' ').trim();
    let neighborhoodFilter: string | null = (rawNeighborhood && !NEIGHBORHOOD_ALL.has(rawNeighborhoodNorm)) ? rawNeighborhood : null; // se "cidade" é na verdade bairro, ou se usuário forneceu bairro explicitamente
    if (rawNeighborhood && !neighborhoodFilter) console.log(`🏘️ Bairro "${rawNeighborhood}" = todos os bairros — filtro ignorado`);
    if (city && state) {
      const corrected = await resolveCityName(adminClient, city, state);
      if (corrected === null) {
        // Region detected (e.g. "Triângulo Mineiro") — switch to state-wide search
        console.log(`🗺️ "${city}" é uma região — busca estadual em ${state}`);
        correctedCity = null;
        city = null;
        isStateOnly = true;
      } else if (corrected !== city) {
        console.log(`✅ Cidade corrigida: "${city}" → "${corrected}"`);
        correctedCity = corrected;
        city = corrected;
      }

      // ===== NEIGHBORHOOD FALLBACK =====
      // Se a "cidade" informada não existe na base CNPJ (ex: Jacarepaguá é bairro do RJ),
      // verifica se existe como BAIRRO. Se sim, libera busca no estado todo e filtra por bairro depois.
      const { data: cityCheck } = await adminClient
        .from('companies')
        .select('id')
        .eq('estado', state)
        .eq('cidade', city)
        .limit(1);
      if (!cityCheck || cityCheck.length === 0) {
        const { data: bairroCheck } = await adminClient
          .from('companies')
          .select('id')
          .eq('estado', state)
          .ilike('bairro', city)
          .limit(1);
        if (bairroCheck && bairroCheck.length > 0) {
          console.log(`🏘️ "${city}" detectado como BAIRRO (não cidade). Buscando no estado ${state} todo e filtrando por bairro.`);
          neighborhoodFilter = city;
          city = null; // remove filtro de cidade — busca no estado todo
        } else {
          // ===== CROSS-STATE FALLBACK =====
          // Ex: "Petrolina, PB" — Petrolina existe em PE, não PB. Procura a cidade em qualquer UF.
          const { data: crossState } = await adminClient
            .from('companies')
            .select('estado')
            .eq('cidade', city)
            .eq('situacao_cadastral', 'ATIVA')
            .limit(50);
          if (crossState && crossState.length > 0) {
            const counts: Record<string, number> = {};
            for (const r of crossState) counts[r.estado] = (counts[r.estado] || 0) + 1;
            const bestState = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
            if (bestState && bestState !== state) {
              console.log(`🗺️ Cidade "${city}" não existe em ${state} — corrigindo UF para ${bestState}`);
              state = bestState;
            }
          }
        }
      }
    }


    // ===== CNAE-ONLY SEARCH (atalho — bypassa fluxo de segmentos) =====
    if (hasCnaeSearch) {
      console.log(`🏷️ CNAE-ONLY SEARCH: ${cnaesList.length} código(s) - ${cnaesList.join(', ')}`);

      // Estratégia: separar query em cnae_principal (indexado, rápido) e cnae_secundaria (ilike, mais lento).
      // Rodamos as duas em paralelo com timeout individual para evitar wall-time do worker.
      const applyCommon = (q: any) => {
        let x = q.eq('situacao_cadastral', 'ATIVA').not('telefone_1', 'is', null);
        if (city) x = x.eq('cidade', city);
        if (metroCities) x = x.in('cidade', metroCities);
        if (state) x = x.eq('estado', state);
        if (neighborhoodFilter) x = x.ilike('bairro', `%${neighborhoodFilter}%`);
        if (bizType === 'matriz') x = x.eq('matriz_filial', 'MATRIZ');
        if (bizType === 'filial') x = x.eq('matriz_filial', 'FILIAL');
        return x;
      };

      const principalQuery = applyCommon(
        adminClient.from('companies').select('*').in('cnae_principal', cnaesList)
      ).limit(8000);

      // cnae_secundaria uses ilike (unindexed). É a query mais pesada — só executa quando
      // há filtro de CIDADE (drasticamente reduz o scan). Em state-only ela sozinha
      // consome todo o wall-time do worker e mata a função. Regra:
      //   - com city → roda (universo pequeno)
      //   - state-only → PULA (evita timeout; principal já cobre o essencial)
      const canRunSecundaria = !!city;
      const secundariaOr = cnaesList.map((code) => `cnae_secundaria.ilike.%${code}%`).join(',');
      const secundariaQuery = canRunSecundaria
        ? applyCommon(
            adminClient.from('companies').select('*').or(secundariaOr)
          ).limit(3000)
        : Promise.resolve({ data: [], error: null });

      const hardTimeout = (ms: number) => new Promise<{ data: any[]; error: any }>((resolve) =>
        setTimeout(() => resolve({ data: [], error: { message: `hard-timeout ${ms}ms` } }), ms)
      );

      const [pRes, sRes] = await Promise.all([
        Promise.race([principalQuery, hardTimeout(35000)]),
        Promise.race([secundariaQuery, hardTimeout(20000)]),
      ]);


      if ((pRes as any).error) console.warn('⚠️ CNAE principal:', (pRes as any).error.message);
      if ((sRes as any).error) console.warn('⚠️ CNAE secundária:', (sRes as any).error.message);

      const merged = new Map<string, any>();
      for (const c of ((pRes as any).data || [])) if (c?.id) merged.set(c.id, c);
      for (const c of ((sRes as any).data || [])) if (c?.id && !merged.has(c.id)) merged.set(c.id, c);
      const cnaeRows = Array.from(merged.values());
      console.log(`🏷️ CNAE-only: principal=${((pRes as any).data || []).length}, secundária=${((sRes as any).data || []).length}, merged=${cnaeRows.length}`);

      const raw = cnaeRows;
      const filtered = raw.filter((c: any) => isPhoneValid(c.telefone_1) || isPhoneValid(c.telefone_2));
      const seenC = new Set<string>();
      const dedup = filtered.filter((c: any) => { if (!c.cnpj) return true; if (seenC.has(c.cnpj)) return false; seenC.add(c.cnpj); return true; });
      const leads = dedup.map((c: any, index: number) => {
        const phone1 = (isSeatingIndustrySegment(c._segment || '') ? hasValidSeatingPhone(c.telefone_1) : isToiletPaperSegment(c._segment || '') ? hasValidToiletPaperPhone(c.telefone_1) : isPhoneValid(c.telefone_1)) ? c.telefone_1 : (c.telefone_2 || '');
        const pv = validatePhone(phone1);
        const nfRaw = (c.nome_fantasia || '').trim();
        const rawName = !nfRaw ? (c.razao_social || 'Empresa') : nfRaw;
        const name = rawName.replace(/[^\s]+/g, (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
        const addr = [c.endereco, c.bairro, c.cidade, c.estado, c.cep]
          .filter(Boolean)
          .map((p: string) => p.replace(/[^\s]+/g, (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
          .join(', ');
        const { employeeCount, companySize, revenue } = estimateCompanySize(c);
        return {
          id: `db-${c.id}-${index}`, name, address: addr || 'Endereço não disponível',
          phone: pv.valid ? pv.normalized : phone1, phoneValid: pv.valid,
          email: c.email ? c.email.toLowerCase() : '', website: null, instagram: '', facebook: '',
          hasWhatsApp: pv.isWhatsApp, placeId: c.id, cnpj: c.cnpj || '',
          category: c.descricao_cnae || 'CNAE', rating: 0, reviews: 0,
          matchScore: 80, confidenceScore: 80, source: 'receita_federal',
          responsible: c.nome_socio || 'Gerente', employeeCount, companySize, revenue,
          openedDate: c.data_abertura || '',
          reasons: [`CNAE ${c.cnae_principal || ''}: ${(c.descricao_cnae || '').toString()}`],
          isMatriz: (c.matriz_filial || '').toUpperCase() === 'MATRIZ',
          digitalPresence: 'unknown', digitalActivity: 'unknown',
          dataQuality: { hasValidPhone: pv.valid, hasSocialMedia: false, hasWhatsApp: pv.isWhatsApp, hasWebsite: false, fromGoogleMaps: false, fromReceitaFederal: true },
          needsReview: false, descricaoCnae: c.descricao_cnae || '', porte: c.porte || '',
          capitalSocial: c.capital_social || 0, nomeSocio: c.nome_socio || '',
          razaoSocial: c.razao_social || '', nomeFantasia: c.nome_fantasia || '',
          telefone1: c.telefone_1 || '', telefone2: c.telefone_2 || '',
          cnaePrincipal: c.cnae_principal || '', cnaeSecundaria: c.cnae_secundaria || '',
          naturezaJuridica: c.natureza_juridica || '', situacaoCadastral: c.situacao_cadastral || '',
          dataSituacaoCadastral: c.data_situacao_cadastral || '', motivoSituacao: c.motivo_situacao || '',
          matrizFilial: c.matriz_filial || '', mei: c.mei || '', simples: c.simples || '',
          endereco: c.endereco || '', complemento: c.complemento || '', bairro: c.bairro || '',
          cidade: c.cidade || '', estado: c.estado || '', cep: c.cep || '',
          faixaEtariaSocio: c.faixa_etaria_socio || '', qualificacaoSocio: c.qualificacao_socio || '',
        };
      });
      console.log(`✅ CNAE-only search: ${raw.length} raw → ${leads.length} leads`);

      // 🩹 Registra o resultado no log. Sem isso o log ficava em results_count=-1
      // e o watchdog (120s) marcava a busca como "timeout / 0 leads" no painel admin,
      // mesmo o usuário tendo recebido os leads normalmente.
      try {
        const cnaeCfg = { ...earlySearchConfig, status: 'completed', cnaeOnly: true };
        const cnaeSample = (leads as any[]).slice(0, 300).map((l: any) => ({
          name: l.name, address: l.address, phone: l.phone, category: l.category,
          website: l.website, instagram: l.instagram, email: l.email,
        }));
        if (earlyLogId) {
          await adminClient.from("search_logs")
            .update({ search_config: cnaeCfg, results_count: leads.length, results: cnaeSample })
            .eq('id', earlyLogId);
        } else if (earlyUserId) {
          await adminClient.from("search_logs").insert({
            user_id: earlyUserId,
            user_email: earlyUserEmail || '',
            search_type: 'leads',
            search_config: cnaeCfg,
            results_count: leads.length,
            results: cnaeSample,
          });
        }
      } catch (e) {
        console.error("⚠️ CNAE-only log update error:", e instanceof Error ? e.message : String(e));
      }

      return new Response(JSON.stringify({ leads }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json', 'X-Leads-Count': String(leads.length) },
      });

    }



    // ===== PARSE SEGMENTS =====
    // Algumas categorias contêm vírgula no nome (ex: "Lojas de Cama, Mesa e Banho").
    // Protegemos essas categorias antes de fazer split por vírgula.
    const COMMA_CATEGORIES = [
      'lojas de cama, mesa e banho',
      'cama, mesa e banho',
    ];
    let segmentToSplit = segment;
    const placeholders: { token: string; original: string }[] = [];
    COMMA_CATEGORIES.forEach((cat, idx) => {
      const re = new RegExp(cat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
      const matches = segmentToSplit.match(re);
      if (matches) {
        matches.forEach((m: string, i: number) => {
          const token = `__CAT_${idx}_${i}__`;
          placeholders.push({ token, original: m });
          segmentToSplit = segmentToSplit.replace(m, token);
        });
      }
    });
    let segments = segmentToSplit.split(',')
      .map((s: string) => {
        let v = s.trim();
        placeholders.forEach(p => { v = v.replace(p.token, p.original); });
        return v;
      })
      .filter((s: string) => s.length > 0);

    // 🛡️ Hard cap on segments per request: 30+ categorias misturadas
    // estouravam CPU/wall-time do worker e geravam 0 leads ou status=-1.
    // Em busca por cidade específica, usamos varredura local leve e podemos aceitar mais segmentos.
    const MAX_SEGMENTS = city && state && !isStateOnly && !nationwide ? 20 : 8;
    let segmentsTruncated = false;
    if (segments.length > MAX_SEGMENTS) {
      console.warn(`⚠️ Too many segments (${segments.length}). Processing only first ${MAX_SEGMENTS}.`);
      segments = segments.slice(0, MAX_SEGMENTS);
      segmentsTruncated = true;
    }
    console.log(`📋 Segments: ${segments.join(' | ')}`);


    // No per-user limits - search all available leads

    // Trial usa o MESMO fluxo da pesquisa normal abaixo.
    // O frontend (TrialSearch.tsx) cuida de mostrar apenas 6 leads + total inflado em 30%.
    if (isTrial) {
      console.log(`🧪 TRIAL MODE: running full search (frontend will limit display)`);
    }

    // No artificial limits - search everything
    const MAX_LEADS = 999999;
    const leadsPerSegment = Math.ceil(MAX_LEADS / segments.length);

    // 🚫 CACHE DESABILITADO: toda pesquisa é executada ao vivo na base local
    // para garantir que melhorias e ajustes (keywords, filtros, etc.) sejam aplicados imediatamente.
    console.log('🔴 CACHE OFF - executando busca ao vivo na base local');

    // ===== QUERY LOCAL DATABASE (PARALLEL) =====
    let allCompanies: any[] = [];

    // Hard cap on total raw companies to prevent CPU Time exceeded errors
    // Edge functions have a strict CPU time limit; processing too many rows in JS will fail.
    // State-wide searches are capped lower because they pull much more data.
    const isHeavySearch = segments.length >= 4 || nationwide;
    // Nacional: cap mais baixo + amostragem (35M registros tornam paginação completa inviável)
    const MAX_TOTAL_RAW = nationwide ? 20_000 : (isStateOnly ? 30_000 : 50_000);

    async function fetchCityNameScan(): Promise<any[] | null> {
      if (!city || !state || isStateOnly || nationwide) return null;

      const CITY_SCAN_LIMIT = 50_000;
      const SMALL_CITY_THRESHOLD = 15_000; // cidades pequenas sempre usam scan (evita zero-result em 1-3 segmentos)
      const CITY_SCAN_PAGE = 1000;
      const CITY_SCAN_CONCURRENCY = 4;

      const { count, error: countErr } = await adminClient
        .from('companies')
        .select('id', { count: 'exact', head: true })
        .eq('estado', state)
        .eq('cidade', city)
        .eq('situacao_cadastral', 'ATIVA');

      if (countErr) {
        console.warn(`⚠️ City scan count failed (${city}/${state}): ${countErr.message}`);
        return null;
      }

      const totalInCity = count || 0;
      if (totalInCity <= 0 || totalInCity > CITY_SCAN_LIMIT) {
        console.log(`⏭️ City scan skipped: ${totalInCity} active companies in ${city}/${state}`);
        return null;
      }
      // Para cidades maiores, só roda em pesquisa pesada (4+ segmentos / nacional) para não competir com FTS
      if (totalInCity > SMALL_CITY_THRESHOLD && !isHeavySearch) {
        return null;
      }

      const normalizeTerm = (s: string) => (s || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const segmentTerms = segments.map((seg: string) => ({
        segment: seg,
        terms: Array.from(new Set(generateSearchTerms(seg).map(normalizeTerm).filter((t: string) => t.length >= 3))),
      }));

      console.log(`🚀 City name scan: ${totalInCity} empresas em ${city}/${state}, ${segments.length} segmentos`);
      const pages = Math.ceil(totalInCity / CITY_SCAN_PAGE);
      const rowsByPage: any[][] = new Array(pages);
      let pageCursor = 0;
      const workers = Array.from({ length: Math.min(CITY_SCAN_CONCURRENCY, pages) }, async () => {
        while (true) {
          const p = pageCursor++;
          if (p >= pages || isNearSoftTimeout()) break;
          const from = p * CITY_SCAN_PAGE;
          const to = from + CITY_SCAN_PAGE - 1;
          const { data, error } = await adminClient
            .from('companies')
            .select('*')
            .eq('estado', state)
            .eq('cidade', city)
            .eq('situacao_cadastral', 'ATIVA')
            .range(from, to);
          if (error) {
            console.warn(`⚠️ City scan page ${p} skipped: ${(error.message || '').slice(0, 150)}`);
            rowsByPage[p] = [];
          } else {
            rowsByPage[p] = data || [];
          }
        }
      });
      await Promise.all(workers);

      const matched: any[] = [];
      const seenIds = new Set<string>();
      for (const pageRows of rowsByPage) {
        for (const c of pageRows || []) {
          if (seenIds.has(c.id)) continue;
          if (!isPhoneValid(c.telefone_1) && !isPhoneValid(c.telefone_2)) continue;
          const nameText = normalizeTerm([c.nome_fantasia, c.razao_social].filter(Boolean).join(' '));
          if (!nameText) continue;
          const hit = segmentTerms.find(({ segment: candidateSegment, terms }: { segment: string; terms: string[] }) =>
            (isBarSegment(candidateSegment) ? matchesBarName(c) : terms.some(t => nameText.includes(t))) && (!isSeatingIndustrySegment(candidateSegment) || matchesSeatingIndustryName(c)) && (!isToiletPaperSegment(candidateSegment) || matchesToiletPaperSegment(c)));
          if (!hit) continue;
          seenIds.add(c.id);
          matched.push({ ...c, _segment: hit.segment });
        }
      }

      console.log(`✅ City name scan matched ${matched.length} empresas em ${Date.now() - FUNCTION_START}ms`);
      return matched;
    }

    const cityScanResults = await fetchCityNameScan();
    const usedCityNameScan = Array.isArray(cityScanResults);
    if (usedCityNameScan) {
      allCompanies = cityScanResults.slice(0, MAX_TOTAL_RAW);
    }

    // Fetch a single segment using paginated queries (SDK caps RPC at 1000 rows)
    // Pre-compute neighborhood filter normalization (used inside fetchSegment)
    const nfNorm = neighborhoodFilter ? normalizeText(neighborhoodFilter).toLowerCase() : null;
    const matchesNeighborhood = (c: any): boolean => {
      if (!passesZone(c)) return false;
      if (!matchesMetro(c)) return false;
      if (!nfNorm) return true;
      const b = (c?.bairro || '').toString();
      if (!b) return false;
      const bn = normalizeText(b).toLowerCase();
      // Match exact OR contains (handles "JACAREPAGUA" matching "JARDIM JACAREPAGUA" variants)
      return bn === nfNorm || bn.includes(nfNorm) || nfNorm.includes(bn);
    };

    async function fetchSegment(seg: string): Promise<any[]> {
      const segLower = seg.toLowerCase();
      const isIndustrySearch = segLower.includes('indústria') || segLower.includes('industria') || segLower.includes('fábrica') || segLower.includes('fabrica');
      // Broad categories like "restaurantes" have 25+ terms (including sub-niches like pizzaria, hamburgueria, sushi)
      // We need ALL terms to ensure sub-niches appear in parent category searches
      // For heavy multi-segment searches, cap terms more aggressively to stay within the time budget
      // Sem corte artificial: usamos TODOS os termos gerados para o segmento.
      // Se faltar algum sinônimo/marca importante, ele deve ser adicionado em
      // generateSearchTerms — não cortado aqui.
      const terms = generateSearchTerms(seg);
      console.log(`📤 Segment "${seg}" search terms (${terms.length})${isHeavySearch ? ' [HEAVY MODE]' : ''}:`, terms);

      const maxPerSegment = Math.min(
        isIndustrySearch ? 50000 : Math.min(leadsPerSegment * 2, 50000),
        Math.max(1000, MAX_TOTAL_RAW - allCompanies.length) // respect global cap
      );
      const targetPerSegment = maxPerSegment;
      if (allCompanies.length >= MAX_TOTAL_RAW) {
        console.log(`⚠️ Segment "${seg}" skipped — global cap reached (${allCompanies.length})`);
        return [];
      }
      const PAGE_SIZE = 1000;
      const seenIds = new Set<string>();
      let bestResults: any[] = [];

      // ===== OPTIMIZATION =====
      // The RPC `search_companies` builds a combined tsquery with OR over all terms.
      // Sending ALL terms in ONE call is dramatically faster than N calls (1 GIN scan vs N).
      // We paginate this single combined query instead of paginating per-term.

      // Helper: run RPC with retry on timeout/pool errors
      const rpcWithRetry = async (params: any, attempts = isHeavySearch ? 1 : 3): Promise<any> => {
        for (let i = 0; i < attempts; i++) {
          const rpcController = new AbortController();
          const rpcTimeoutMs = isHeavySearch ? 12_000 : 25_000;
          const rpcTimer = setTimeout(() => rpcController.abort(), rpcTimeoutMs);
          const rpcQuery: any = adminClient.rpc('search_companies', params);
          const rpcWithAbort = rpcQuery.abortSignal?.(rpcController.signal) ?? rpcQuery;
          const hardTimeout = new Promise<{ data: null; error: { message: string } }>((resolve) =>
            setTimeout(() => resolve({ data: null, error: { message: `hard-timeout-${rpcTimeoutMs}ms` } }), rpcTimeoutMs + 1000)
          );
          const r: any = await Promise.race([rpcWithAbort, hardTimeout]);
          clearTimeout(rpcTimer);
          if (!r.error) return r;
          const msg = String(r.error?.message || '').toLowerCase();
          const retriable = msg.includes('timeout') || msg.includes('connection pool') || msg.includes('502') || msg.includes('bad gateway');
          if (!retriable || i === attempts - 1) return r;
          // exponential backoff: 500ms, 1500ms
          await new Promise(res => setTimeout(res, 500 * Math.pow(3, i)));
        }
      };

      // Helper: run promises with concurrency limit
      const runPool = async <T>(items: any[], fn: (item: any) => Promise<T>, concurrency: number): Promise<T[]> => {
        const results: T[] = new Array(items.length);
        let idx = 0;
        const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
          while (true) {
            const myIdx = idx++;
            if (myIdx >= items.length) break;
            results[myIdx] = await fn(items[myIdx]);
          }
        });
        await Promise.all(workers);
        return results;
      };

      // ===== METRO REGION FAST PATH =====
      // Regiões metropolitanas (ex: "Grande Porto Alegre") NÃO devem varrer o estado inteiro:
      // a query FTS estadual com dezenas/centenas de termos estoura o timeout e retorna 0.
      // Consultamos cada cidade da região separadamente (filtro indexado por cidade).
      if (metroCities && metroCities.length > 0) {
        // Termos são divididos em blocos: uma tsquery com 100+ termos faz o Postgres
        // varrer o índice inteiro e estourar o statement timeout (retornando 0 leads).
        const CHUNK = 12;
        const termChunks: string[][] = [];
        for (let i = 0; i < terms.length; i += CHUNK) termChunks.push(terms.slice(i, i + CHUNK));

        const metroJobs: { cityName: string; chunk: string[]; idx: number }[] = [];
        termChunks.forEach((chunk, idx) => {
          for (const mc of metroCities) metroJobs.push({ cityName: mc, chunk, idx });
        });


        const metroResults = await runPool(metroJobs, async (job: { cityName: string; chunk: string[]; idx: number }) => {
          if (isNearSoftTimeout()) return { data: null, error: { message: 'soft-timeout' }, cityName: job.cityName, idx: job.idx };
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 15_000);
          const q: any = adminClient.rpc('search_companies_exact_city', {
            p_city: job.cityName,
            p_state: state || null,
            p_search_terms: job.chunk,
            p_biz_type: bizType || 'all',
            p_limit_val: PAGE_SIZE,
            p_offset_val: 0,
          });
          const withAbort = q.abortSignal?.(ctrl.signal) ?? q;
          const r: any = await Promise.race([
            withAbort,
            new Promise((resolve) => setTimeout(() => resolve({ data: null, error: { message: 'hard-timeout-16s' } }), 16_000)),
          ]);
          clearTimeout(timer);
          return { ...r, cityName: job.cityName, idx: job.idx };
        }, 12);

        let metroErrors = 0;
        for (const r of metroResults) {
          if (!r) continue;
          if (r.error) {
            metroErrors++;
            continue;
          }
          for (const c of (r.data || [])) {
            if (!seenIds.has(c.id) && matchesNeighborhood(c)) { seenIds.add(c.id); bestResults.push(c); }
          }
        }

        console.log(`🌆 Metro "${seg}": ${bestResults.length} leads | ${metroCities.length} cidades × ${termChunks.length} blocos | ${metroErrors} falhas | ${Date.now() - FUNCTION_START}ms`);
        return bestResults.map((c: any) => ({ ...c, _segment: seg })).filter(passesSeatingIndustry).filter(passesToiletPaperIndustry).filter(passesBarSegment).filter(passesRepresentativeSegment);
      }


      // ===== SINGLE CITY FAST PATH =====
      // Em cidades grandes (ex: Santo André com 122k empresas), a RPC `search_companies`
      // com dezenas de termos em uma única tsquery estoura o statement timeout e todas as
      // páginas voltam abortadas → 0 leads. Usamos a mesma estratégia da região metro:
      // filtro exato de cidade (indexado) + termos divididos em blocos pequenos.
      let cityFastPathOk = false;
      if (city && !nationwide) {

        const CHUNK = 12;
        const cityTermChunks: string[][] = [];
        for (let i = 0; i < terms.length; i += CHUNK) cityTermChunks.push(terms.slice(i, i + CHUNK));
        const PAGES_PER_CHUNK = 2;
        const cityJobs: { chunk: string[]; page: number }[] = [];
        cityTermChunks.forEach((chunk) => {
          for (let p = 0; p < PAGES_PER_CHUNK; p++) cityJobs.push({ chunk, page: p });
        });

        const cityResults = await runPool(cityJobs, async (job: { chunk: string[]; page: number }) => {
          if (isNearSoftTimeout()) return { data: null, error: { message: 'soft-timeout' } };
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 15_000);
          const q: any = adminClient.rpc('search_companies_exact_city', {
            p_city: city,
            p_state: state || null,
            p_search_terms: job.chunk,
            p_biz_type: bizType || 'all',
            p_limit_val: PAGE_SIZE,
            p_offset_val: job.page * PAGE_SIZE,
          });
          const withAbort = q.abortSignal?.(ctrl.signal) ?? q;
          const r: any = await Promise.race([
            withAbort,
            new Promise((resolve) => setTimeout(() => resolve({ data: null, error: { message: 'hard-timeout-16s' } }), 16_000)),
          ]);
          clearTimeout(timer);
          return r;
        }, 10);

        let cityErrors = 0;
        for (const r of cityResults) {
          if (!r) continue;
          if (r.error) { cityErrors++; continue; }
          for (const c of (r.data || [])) {
            if (!seenIds.has(c.id) && matchesNeighborhood(c)) { seenIds.add(c.id); bestResults.push(c); }
          }
        }
        console.log(`🏙️ City fast path "${seg}" (${city}/${state}): ${bestResults.length} leads | ${cityTermChunks.length} blocos | ${cityErrors} falhas | ${Date.now() - FUNCTION_START}ms`);
        cityFastPathOk = bestResults.length > 0;
        if (!cityFastPathOk) console.log(`↩️ City fast path vazio — seguindo para busca padrão`);

      }

      // Phase 1: Fetch first batch of pages in parallel using the COMBINED query


      // (all terms OR'd together in a single tsquery — one GIN index scan in Postgres).
      const PAGE_CONCURRENCY = isHeavySearch ? 1 : 5;
      const INITIAL_PAGES = nationwide ? 4 : (isHeavySearch ? 1 : 15);
      const initialPageNums = cityFastPathOk ? [] : Array.from({ length: INITIAL_PAGES }, (_, i) => i);


      const initialPages = await runPool(initialPageNums, async (p: number) => {
        const r = await rpcWithRetry({
          p_city: city || null,
          p_state: state || null,
          p_search_terms: terms,
          p_biz_type: bizType || 'all',
          p_limit_val: PAGE_SIZE,
          p_offset_val: p * PAGE_SIZE,
        });
        return { ...r, pageIdx: p };
      }, PAGE_CONCURRENCY);

      let lastPageFull = false;
      let highestPageFetched = -1;
      for (const r of initialPages.sort((a, b) => a.pageIdx - b.pageIdx)) {
        if (r.error) {
          console.error(`❌ DB error page ${r.pageIdx} "${seg}":`, r.error.message);
          continue;
        }
        if (r.data && r.data.length > 0) {
          for (const c of r.data) {
            if (!seenIds.has(c.id) && matchesNeighborhood(c)) { seenIds.add(c.id); bestResults.push(c); }
          }
          highestPageFetched = Math.max(highestPageFetched, r.pageIdx);
          lastPageFull = r.data.length === PAGE_SIZE;
        }
      }

      console.log(`📊 Phase 1 "${seg}": ${bestResults.length} results (${INITIAL_PAGES} pages, lastFull=${lastPageFull})`);

      // FALLBACK: If tsvector returned 0 (search_vector not populated for this region),
      // retry with ILIKE-based search which doesn't depend on the materialized vector.
      if (bestResults.length === 0 && !nationwide) {
        // ILIKE fallback — busca direta no nome. Reduzido para evitar 502 (gateway 60s).
        const ilikeTerms = Array.from(new Set(
          (terms || [])
            .map((t: string) => (t || '').trim())
            .filter((t: string) => t.length >= 5 && !/[áéíóúâêôãõç]/i.test(t))
        )).slice(0, 6); // menos termos = query mais leve
        console.log(`🔄 Phase 1 "${seg}" empty — falling back to ILIKE search (${ilikeTerms.length} terms)`);

        // Sequencial, páginas pequenas, com abort para não travar no gateway
        const ILIKE_PAGE = 500;
        const ILIKE_MAX_PAGES = 2;
        for (let p = 0; p < ILIKE_MAX_PAGES; p++) {
          if (isNearSoftTimeout()) break;
          try {
            const ilikeController = new AbortController();
            const ilikeTimer = setTimeout(() => ilikeController.abort(), 25000);
            const r: any = await (adminClient.rpc('search_companies_ilike', {
              p_city: city || null,
              p_state: state || null,
              p_search_terms: ilikeTerms,
              p_biz_type: bizType || 'all',
              p_limit_val: ILIKE_PAGE,
              p_offset_val: p * ILIKE_PAGE,
            }) as any).abortSignal?.(ilikeController.signal) ?? adminClient.rpc('search_companies_ilike', {
              p_city: city || null, p_state: state || null, p_search_terms: ilikeTerms,
              p_biz_type: bizType || 'all', p_limit_val: ILIKE_PAGE, p_offset_val: p * ILIKE_PAGE,
            });
            clearTimeout(ilikeTimer);
            if (r.error) {
              console.warn(`⚠️ ILIKE fallback skipped "${seg}" page ${p}: ${(r.error.message || '').slice(0, 150)}`);
              break;
            }
            if (!r.data || r.data.length === 0) break;
            for (const c of r.data) {
              if (!seenIds.has(c.id) && matchesNeighborhood(c)) { seenIds.add(c.id); bestResults.push(c); }
            }
            if (r.data.length < ILIKE_PAGE) break;
          } catch (e: any) {
            console.warn(`⚠️ ILIKE fallback aborted "${seg}":`, (e?.message || 'error').slice(0, 100));
            break;
          }
        }
        console.log(`🔄 ILIKE fallback "${seg}": ${bestResults.length} results`);
      }


      // Phase 2: Continue paginating in parallel batches if last page was full
      // (means there's likely more data). Stop on soft-timeout, target reached, or empty page.
      if (lastPageFull && bestResults.length < targetPerSegment && !nationwide && !isHeavySearch) {
        const MAX_EXTRA_BATCHES = isHeavySearch ? 2 : 6;
        let nextPage = highestPageFetched + 1;
        let stop = false;

        for (let batch = 0; batch < MAX_EXTRA_BATCHES && !stop; batch++) {
          if (bestResults.length >= targetPerSegment || isNearSoftTimeout()) break;

          const pageNums = Array.from({ length: PAGE_CONCURRENCY }, (_, i) => nextPage + i);
          nextPage += PAGE_CONCURRENCY;

          const pages = await runPool(pageNums, async (p: number) => {
            const r = await rpcWithRetry({
              p_city: city || null,
              p_state: state || null,
              p_search_terms: terms,
              p_biz_type: bizType || 'all',
              p_limit_val: PAGE_SIZE,
              p_offset_val: p * PAGE_SIZE,
            });
            return { ...r, pageIdx: p };
          }, PAGE_CONCURRENCY);

          let batchHadFullPage = false;
          for (const r of pages.sort((a, b) => a.pageIdx - b.pageIdx)) {
            if (r.error) { stop = true; continue; }
            if (!r.data || r.data.length === 0) { stop = true; continue; }
            for (const c of r.data) {
              if (!seenIds.has(c.id) && matchesNeighborhood(c)) { seenIds.add(c.id); bestResults.push(c); }
            }
            if (r.data.length === PAGE_SIZE) batchHadFullPage = true;
          }

          if (!batchHadFullPage) stop = true;
        }
      }

      // ===== CNAE-BASED SEARCH (paralelo ao tsquery) =====
      // Para nichos onde o nome da empresa não contém a palavra-chave (ex: DAJU LTDA),
      // buscamos diretamente por CNAEs oficiais. Esses resultados pulam o filtro de relevância.
      const cnaes = (isSeatingIndustrySegment(seg) || isToiletPaperSegment(seg)) ? [] : getCnaesForSegment(seg);
      // Pula CNAE search em multi-segment (4+) porque .or(cnae_secundaria.ilike.%XXX%)
      // em 35M linhas trava o Postgres e o abortSignal do supabase-js NÃO mata a query.
      const skipCnaeForMultiSeg = segments.length >= 4;
      if (cnaes.length > 0 && !isNearSoftTimeout() && !nationwide && !skipCnaeForMultiSeg) {
        console.log(`🏷️ CNAE search "${seg}": ${cnaes.length} CNAEs - ${cnaes.join(', ')}`);
        // Pré-passe rápido: cnae_principal via .in() (index scan). Garante
        // que agropecuária sempre tenha resultados via CNAE mesmo se ilike travar.
        try {
          
          // Pré-passe por cnae_principal é indexado e barato: roda para TODOS os
          // segmentos com CNAE mapeado (antes só agro), garantindo leads mesmo
          // quando o passe .or(cnae_secundaria.ilike) estoura o hard-timeout.
          const isAgroPre = true;
          if (isAgroPre) {
            let qPre = adminClient
              .from('companies')
              .select('*')
              .in('cnae_principal', cnaes)
              .eq('situacao_cadastral', 'ATIVA')
              .not('telefone_1', 'is', null);
            if (city) qPre = qPre.eq('cidade', city);
            if (state) qPre = qPre.eq('estado', state);
            if (neighborhoodFilter) qPre = qPre.ilike('bairro', `%${neighborhoodFilter}%`);
            if (bizType === 'matriz') qPre = qPre.eq('matriz_filial', 'MATRIZ');
            if (bizType === 'filial') qPre = qPre.eq('matriz_filial', 'FILIAL');
            const preHard = new Promise<{ data: null; error: { message: string } }>((resolve) =>
              setTimeout(() => resolve({ data: null, error: { message: 'pre-hard-20s' } }), 20000)
            );
            const { data: preData, error: preErr } = await Promise.race([qPre.limit(5000), preHard]);
            if (!preErr && preData) {
              let addedPre = 0;
              for (const c of preData) {
                if (!seenIds.has(c.id) && matchesNeighborhood(c)) {
                  seenIds.add(c.id);
                  bestResults.push({ ...c, _viaCnae: true, _viaCnaePrincipal: true });
                  addedPre++;
                }
              }
              console.log(`🏷️ CNAE pré-passe (principal) "${seg}": +${addedPre} novos (total: ${preData.length})`);
            } else if (preErr) {
              console.warn(`⚠️ CNAE pré-passe falhou "${seg}": ${(preErr.message || '').slice(0,120)}`);
            }
          }
        } catch (e) {
          console.warn(`⚠️ CNAE pré-passe erro "${seg}":`, ((e as Error).message || '').slice(0, 100));
        }

        // Passe pesado (cnae_secundaria ilike): com muitos CNAEs o Postgres sempre
        // estoura o statement timeout e ainda consome 18s do orçamento da função,
        // empurrando a busca para o retorno parcial. O pré-passe indexado já cobre.
        const skipHeavyCnaePass = cnaes.length > 25 && !city;
        try {
          if (skipHeavyCnaePass) {
            console.log(`⏭️ CNAE passe secundário pulado "${seg}" (${cnaes.length} CNAEs em busca estadual)`);
            throw { __skip: true };
          }
          const cnaeOrFilter = cnaes
            .map(code => `cnae_principal.eq.${code},cnae_secundaria.ilike.%${code}%`)
            .join(',');

          let q = adminClient
            .from('companies')
            .select('*')
            .or(cnaeOrFilter)
            .eq('situacao_cadastral', 'ATIVA')
            .not('telefone_1', 'is', null);
          if (city) q = q.eq('cidade', city);
          if (state) q = q.eq('estado', state);
          if (neighborhoodFilter) q = q.ilike('bairro', `%${neighborhoodFilter}%`);
          if (bizType === 'matriz') q = q.eq('matriz_filial', 'MATRIZ');
          if (bizType === 'filial') q = q.eq('matriz_filial', 'FILIAL');
          // Timeouts maiores para segmentos que dependem fortemente do CNAE (agropecuária)
          const segNormForTimeout = seg.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          const isAgroSeg = segNormForTimeout.includes('agropecuar') || segNormForTimeout.includes('agricol');
          const softMs = isAgroSeg ? 40000 : 15000;
          const hardMs = isAgroSeg ? 45000 : 18000;
          const cnaeController = new AbortController();
          const cnaeTimer = setTimeout(() => cnaeController.abort(), softMs);
          const qWithAbort: any = (q as any).abortSignal?.(cnaeController.signal) ?? q;
          // HARD timeout via Promise.race — abortSignal não mata a query no Postgres,
          // sem race o worker fica preso aguardando para sempre.
          const cnaePromise = qWithAbort.limit(5000);
          const cnaeHardTimeout = new Promise<{ data: null; error: { message: string } }>((resolve) =>
            setTimeout(() => resolve({ data: null, error: { message: `hard-timeout-${hardMs}ms` } }), hardMs)
          );
          const { data: cnaeData, error: cnaeErr } = await Promise.race([cnaePromise, cnaeHardTimeout]);
          clearTimeout(cnaeTimer);
          if (cnaeErr) {
            console.warn(`⚠️ CNAE search skipped "${seg}": ${(cnaeErr.message || '').slice(0, 150)}`);
          } else if (cnaeData) {
            let added = 0;
            for (const c of cnaeData) {
              if (!seenIds.has(c.id) && matchesNeighborhood(c)) {
                seenIds.add(c.id);
                bestResults.push({ ...c, _viaCnae: true });
                added++;
              }
            }
            console.log(`🏷️ CNAE search "${seg}" (principal+secundária): +${added} novos (total CNAE: ${cnaeData.length})`);
          }
        } catch (e) {
          if (!(e as any)?.__skip) console.warn(`⚠️ CNAE search aborted "${seg}":`, ((e as Error).message || '').slice(0, 100));
        }
      } else if (cnaes.length > 0 && skipCnaeForMultiSeg) {
        console.log(`⏭️ CNAE skip "${seg}" (multi-segment=${segments.length}, evita travar Postgres)`);
      }

      console.log(`📊 Segment "${seg}": ${bestResults.length} total results`);
      return bestResults.map((c: any) => ({ ...c, _segment: seg })).filter(passesSeatingIndustry).filter(passesToiletPaperIndustry).filter(passesBarSegment).filter(passesRepresentativeSegment);
    }

    if (!usedCityNameScan) {
      // Run segments in parallel. Heavy multi-segment searches use lower concurrency to avoid DB timeouts.
      const SEGMENT_CONCURRENCY = isHeavySearch ? 1 : 5;
      const segmentResults: any[][] = new Array(segments.length);
      let segIdx = 0;
      const segWorkers = Array.from({ length: Math.min(SEGMENT_CONCURRENCY, segments.length) }, async () => {
        while (true) {
          const myIdx = segIdx++;
          if (myIdx >= segments.length) break;
          if (isNearSoftTimeout()) {
            console.warn(`⏱️ Soft timeout reached — skipping segment "${segments[myIdx]}" and remaining`);
            segmentResults[myIdx] = [];
            continue;
          }
          segmentResults[myIdx] = await fetchSegment(segments[myIdx]);
        }
      });
      await Promise.all(segWorkers);
      for (const sr of segmentResults) {
        const remaining = MAX_TOTAL_RAW - allCompanies.length;
        if (remaining <= 0) break;
        allCompanies.push(...sr.slice(0, remaining));
      }
    }

    // Reviewed CNPJs are fetched directly; each category uses its own registry so
    // suppliers and distributors can never leak into manufacturer-only results.
    const toiletPaperSegments = segments.filter((s: string) => isToiletPaperSegment(s));
    for (const toiletPaperSegment of toiletPaperSegments) {
      try {
        let verifiedQuery = adminClient
          .from('companies')
          .select('*')
          .in('cnpj', isToiletPaperSupplierSegment(toiletPaperSegment) ? verifiedToiletPaperSupplierCnpjs : verifiedToiletPaperManufacturerCnpjs)
          .eq('situacao_cadastral', 'ATIVA');
        if (state) verifiedQuery = verifiedQuery.eq('estado', state);
        if (metroCities && metroCities.length > 0) verifiedQuery = verifiedQuery.in('cidade', metroCities);
        else if (city) verifiedQuery = verifiedQuery.eq('cidade', city);
        if (bizType === 'matriz' || bizType === 'filial') {
          verifiedQuery = verifiedQuery.eq('matriz_filial', bizType === 'matriz' ? 'MATRIZ' : 'FILIAL');
        }
        const { data: verifiedCompanies, error: verifiedError } = await verifiedQuery;
        if (verifiedError) {
          console.warn(`⚠️ Verified toilet-paper CNPJs failed: ${verifiedError.message}`);
        } else {
          const seenCompanyIds = new Set(allCompanies.map((c: any) => c.id));
          for (const company of verifiedCompanies || []) {
            if (seenCompanyIds.has(company.id)) continue;
            seenCompanyIds.add(company.id);
            allCompanies.push({ ...company, _segment: toiletPaperSegment, _toiletPaperVerified: true, _toiletPaperReviewedAs: isToiletPaperSupplierSegment(toiletPaperSegment) ? 'supplier' : 'manufacturer', _verifiedDisplayName: getToiletPaperVerification(company)?.company });
          }
          console.log(`🧻 Verified toilet-paper companies added: ${verifiedCompanies?.length || 0}`);
        }
      } catch (error) {
        console.warn('⚠️ Verified toilet-paper lookup failed:', (error as Error).message);
      }
    }

    console.log(`📊 Total raw companies: ${allCompanies.length} (capped at ${MAX_TOTAL_RAW}) (elapsed: ${Date.now() - FUNCTION_START}ms)`);

    // ===== EMERGENCY EARLY RETURN: if near timeout, return what we have =====
    // This helper transforms raw companies into leads quickly (no heavy filters)
    // Filtros negativos essenciais aplicados TAMBÉM no caminho rápido (near timeout),
    // senão lixo como "fundo de investimento multimercado" vaza nos resultados parciais.
    const QUICK_NEGATIVE_RULES: { match: RegExp; blocks: RegExp[]; badCnae?: RegExp }[] = [
      {
        match: /mercad|mercearia|supermercad|minimercad/,
        badCnae: /^(64|65|66)/,
        blocks: [
          /mercado\s+financeiro/,
          /fundo[s]?\s+de\s+invest/,
          /multimercado/,
          /mercado\s+de\s+capitais|mercado\s+futuro|mercado\s+imobiliario|mercado\s+de\s+cambio/,
          /\bfidc\b|\bfip\b|\bfii\b|securitizadora|gestora\s+de\s+recursos|asset\s+management/,
          /corretora|distribuidora\s+de\s+titulos|titulos\s+e\s+valores\s+mobiliarios|\bctvm\b|\bdtvm\b/,
          /banco\s|financeira|credito\s+e\s+investimento|investimentos\s+ltda|holding|participacoes/,
          /consorcio|seguradora|previdencia|capitalizacao|criptomoeda|cripto\b|trading\s+de/,
        ],
      },
      {
        match: /roda/,
        blocks: [
          /cadeira[s]?\s+de\s+roda/,
          /basquete|futebol|handebol|volei|paradesport|paralimp/,
          /associac|federac|confederac|sindicat/,
        ],
      },
      {
        // Produtos naturais / orgânicos — "natural" aparece em muitos setores
        match: /produtos naturais|loja natural|emporio natural|produtos organicos|naturais/,
        blocks: [
          /\bgas\s+natural\b|\bgnv\b|petroleo|combustivel|posto\s+de\s+gasolina|energia\s+natural/,
          /pedra[s]?\s+natur|marmore|granito|marmoraria|mineracao|extracao\s+mineral|areia|britagem/,
          /recursos\s+naturais|ciencias\s+naturais|reserva\s+natural|parque\s+natural|meio\s+ambiente|ambiental|reflorestamento|saneamento/,
          /fibra[s]?\s+natur|borracha\s+natural|latex|madeira|couro\s+natur|textil|malharia|confec|tecelagem|acessorios|bijuteria|calcados/,
          /cabelo[s]?\s+natur|peruca|mega\s?hair|unha|salao\s+de\s+beleza|barbearia|estetica|\bspa\b|massagem/,
          /agua\s+mineral|envasadora|engarrafadora/,
          /piscina|paisagismo|jardinagem|floricultura|\bgrama\b|gramado|\bpet\b|petshop|pet\s+shop|veterinar|racao/,
          /academia|clinica|consultorio|hospital|laboratorio\s+de\s+analises|odontolog|fisioterap|psicolog/,
          /escola|colegio|creche|curso|faculdade|universidade|treinamento/,
          /construtora|imobiliaria|incorporadora|transportadora|condominio|engenharia|arquitetura|limpeza\s+predial/,
          /gestora\s+de\s+recursos|fundo[s]?\s+de\s+invest|holding|participacoes|corretora|seguros/,
          /funeraria|turismo|hotel|pousada|publicidade|software/,
        ],
      },
    ];
    const quickNorm = (v: string) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const quickSegNorms = (segments || []).map((s: string) => quickNorm(s));
    const passesQuickNegative = (c: any) => {
      const segNorm = `${quickNorm(c._segment || '')} ${quickSegNorms.join(' ')}`;
      const hay = `${quickNorm(c.nome_fantasia)} ${quickNorm(c.razao_social)}`;
      const cnaeP = String(c.cnae_principal || '').replace(/\D/g, '');
      for (const rule of QUICK_NEGATIVE_RULES) {
        if (!rule.match.test(segNorm)) continue;
        if (rule.badCnae && rule.badCnae.test(cnaeP)) return false;
        if (rule.blocks.some((rx) => rx.test(hay))) return false;
      }
      return true;
    };

    const buildQuickLeads = (companies: any[]) => {
      // Remove lixo óbvio ANTES do cap, para não desperdiçar as 3k vagas
      companies = deduplicateBars(companies.filter(passesZone).filter(passesSeatingIndustry).filter(passesToiletPaperIndustry).filter(passesBarSegment).filter(passesRepresentativeSegment).filter(passesQuickNegative));
      // Cap input to avoid CPU time exceeded on transformation
      const capped = companies.length > 3_000 ? companies.slice(0, 3_000) : companies;
      // Quick phone filter
      let filtered = capped.filter(c => isPhoneValid(c.telefone_1) || isPhoneValid(c.telefone_2));
      // Quick CNPJ dedup
      const seen = new Set<string>();
      filtered = filtered.filter(c => { if (!c.cnpj) return true; if (seen.has(c.cnpj)) return false; seen.add(c.cnpj); return true; });
      // Transform to lead format
      return filtered.map((c: any, index: number) => {
        const phone1 = (isSeatingIndustrySegment(c._segment || '') ? hasValidSeatingPhone(c.telefone_1) : isToiletPaperSegment(c._segment || '') ? hasValidToiletPaperPhone(c.telefone_1) : isPhoneValid(c.telefone_1)) ? c.telefone_1 : (c.telefone_2 || '');
        const phoneValidation = validatePhone(phone1);
        const nfRaw = (c.nome_fantasia || '').trim();
        const isWeirdName = !nfRaw || /^\*+$/.test(nfRaw) || /^[^a-zA-Z0-9À-ÿ\s]{2,}/.test(nfRaw) || !/[a-zA-ZÀ-ÿ]{2,}/.test(nfRaw);
        const hasRazaoSocial = c.razao_social && c.razao_social.trim().length > 3;
        let rawName = isWeirdName && c._verifiedDisplayName ? c._verifiedDisplayName : isWeirdName ? (c.razao_social || 'Empresa') : nfRaw;
        const name = rawName.replace(/[^\s]+/g, (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
        const addressParts = [c.endereco, c.bairro, c.cidade, c.estado, c.cep].filter(Boolean);
        const address = addressParts.map((p: string) => p.replace(/[^\s]+/g, (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(', ');
        const { employeeCount, companySize, revenue } = estimateCompanySize(c);
        return {
          id: `db-${c.id}-${index}`, name, address: address || 'Endereço não disponível',
          phone: phoneValidation.valid ? phoneValidation.normalized : phone1, phoneValid: phoneValidation.valid,
          email: c.email ? c.email.toLowerCase() : '', website: null, instagram: '', facebook: '',
          hasWhatsApp: phoneValidation.isWhatsApp, placeId: c.id, cnpj: c.cnpj || '',
          category: c._segment || segment, rating: 0, reviews: 0,
          matchScore: 70, confidenceScore: 70, source: 'receita_federal',
          responsible: c.nome_socio || 'Gerente', employeeCount, companySize, revenue,
          openedDate: c.data_abertura || '', reasons: ['Encontrado na base da Receita Federal'],
          isMatriz: (c.matriz_filial || '').toUpperCase() === 'MATRIZ',
          digitalPresence: 'unknown', digitalActivity: 'unknown',
          dataQuality: { hasValidPhone: phoneValidation.valid, hasSocialMedia: false, hasWhatsApp: phoneValidation.isWhatsApp, hasWebsite: false, fromGoogleMaps: false, fromReceitaFederal: true },
          needsReview: false, descricaoCnae: c.descricao_cnae || '', porte: c.porte || '',
          capitalSocial: c.capital_social || 0, nomeSocio: c.nome_socio || '',
          razaoSocial: c.razao_social || '', nomeFantasia: c.nome_fantasia || '',
          telefone1: c.telefone_1 || '', telefone2: c.telefone_2 || '',
          cnaePrincipal: c.cnae_principal || '', cnaeSecundaria: c.cnae_secundaria || '',
          naturezaJuridica: c.natureza_juridica || '', situacaoCadastral: c.situacao_cadastral || '',
          dataSituacaoCadastral: c.data_situacao_cadastral || '', motivoSituacao: c.motivo_situacao || '',
          matrizFilial: c.matriz_filial || '', mei: c.mei || '', simples: c.simples || '',
          endereco: c.endereco || '', complemento: c.complemento || '', bairro: c.bairro || '',
          cidade: c.cidade || '', estado: c.estado || '', cep: c.cep || '',
          faixaEtariaSocio: c.faixa_etaria_socio || '', qualificacaoSocio: c.qualificacao_socio || '',
        };
      });
    };

    if (isNearSoftTimeout() && allCompanies.length > 0) {
      console.log(`⚠️ NEAR TIMEOUT — returning ${allCompanies.length} partial results without full filtering`);
      // Cap to 10K to avoid CPU death during transformation
      const quickInput = allCompanies.length > 3_000 ? allCompanies.slice(0, 3_000) : allCompanies;
      const quickLeads = buildQuickLeads(quickInput);
      if (quickLeads.length > 0) {
        // 🩹 Atualiza o log para não ficar preso em status=started/results_count=-1
        if (earlyLogId && earlyAdminClient) {
          try {
            await earlyAdminClient.from("search_logs")
              .update({
                search_config: { ...(earlySearchConfig || {}), status: 'partial', partial: true },
                results_count: quickLeads.length,
              })
              .eq('id', earlyLogId);
          } catch (_e) { /* swallow */ }
        }
        return new Response(JSON.stringify({ leads: quickLeads, partial: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }


    // Segment-specific name qualification precedes dedup and every later fallback.
    allCompanies = deduplicateBars(allCompanies.filter(passesZone).filter(passesSeatingIndustry).filter(passesToiletPaperIndustry).filter(passesBarSegment).filter(passesRepresentativeSegment));

    // ===== FILTER: valid phone required (check both telefone_1 and telefone_2) =====
    allCompanies = allCompanies.filter(c => isPhoneValid(c.telefone_1) || isPhoneValid(c.telefone_2));
    console.log(`📞 After phone filter: ${allCompanies.length}`);

    // ===== METRO REGION FILTER =====
    if (metroCities) {
      const beforeMetro = allCompanies.length;
      allCompanies = allCompanies.filter(matchesMetro);
      console.log(`🌆 Metro filter: ${beforeMetro} → ${allCompanies.length}`);
    }

    // ===== NEIGHBORHOOD FILTER (when "city" was actually a neighborhood) =====
    if (neighborhoodFilter) {
      const nf = normalizeText(neighborhoodFilter).toLowerCase();
      const before = allCompanies.length;
      allCompanies = allCompanies.filter(c => {
        const b = (c.bairro || '').toString();
        return normalizeText(b).toLowerCase() === nf;
      });
      console.log(`🏘️ Neighborhood filter "${neighborhoodFilter}": ${before} → ${allCompanies.length}`);
    }

    // ===== DEDUPLICATE by CNPJ (exact same record) =====
    const seenCnpj = new Set<string>();
    allCompanies = allCompanies.filter(c => {
      if (!c.cnpj) return true;
      if (seenCnpj.has(c.cnpj)) return false;
      seenCnpj.add(c.cnpj);
      return true;
    });
    console.log(`📊 After CNPJ dedup: ${allCompanies.length}`);

    // ===== PRE-COMPUTE NORMALIZED NAMES (once per company, reused in all filters) =====
    // This avoids calling normalizeText() hundreds of thousands of times across filters.
    for (const c of allCompanies) {
      c._nfNorm = (c.nome_fantasia || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim().toLowerCase();
      c._rsNorm = (c.razao_social || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim().toLowerCase();
      c._nameText = `${c._nfNorm} ${c._rsNorm}`;
    }
    console.log(`🔤 Pre-computed normalized names for ${allCompanies.length} companies (elapsed: ${Date.now() - FUNCTION_START}ms)`);

    // ===== GLOBAL COMPANY BLACKLIST =====
    // Empresas explicitamente banidas pelo usuário — nunca devem aparecer em nenhum resultado.
    const GLOBAL_BLACKLIST_PATTERNS: RegExp[] = [
      /\bcem\s*lixo\b/i,
      /\ba3t\b.*intermediac/i,
      /intermediac[aã]o\s+de\s+neg[oó]cios/i,
      /\bagricola\s+sol\b/i,
    ];
    const beforeBlacklist = allCompanies.length;
    allCompanies = allCompanies.filter((c: any) => {
      const hay = `${c._nfNorm} ${c._rsNorm}`;
      for (const rx of GLOBAL_BLACKLIST_PATTERNS) {
        if (rx.test(hay)) {
          console.log(`🚫 Blacklist removeu: ${c.razao_social || c.nome_fantasia}`);
          return false;
        }
      }
      return true;
    });
    console.log(`🚫 Blacklist: ${beforeBlacklist} → ${allCompanies.length}`);

    // ===== FILTROS NEGATIVOS POR SEGMENTO =====
    // Evita falsos positivos onde as palavras do termo aparecem soltas no nome
    // (ex.: "Liga de Basquete em Cadeira de Rodas" caindo em "Lojas de Rodas Esportivas").
    const SEGMENT_NEGATIVE_PATTERNS: { match: RegExp; blocks: RegExp[] }[] = [
      {
        match: /roda/,
        blocks: [
          /cadeira[s]?\s+de\s+roda/i,
          /\bliga\b/i,
          /basquete|futebol|handebol|volei|paradesport|paralimp/i,
          /associac|federac|clube|esporte\s+clube|confederac|sindicat|instituto|ong\b/i,
          /moinho|roda\s+d[' ]?agua/i,
        ],
      },
      {
        // "Mercados"/"Mercearias" nunca devem trazer mercado financeiro
        match: /mercad|mercearia|supermercad|minimercad/,
        blocks: [
          /mercado\s+financeiro/i,
          /fundo[s]?\s+de\s+investimento|fundo\s+de\s+invest/i,
          /\bfi[ac]?\s+multimercado\b|multimercado/i,
          /mercado\s+de\s+capitais|mercado\s+futuro|mercado\s+imobiliario|mercado\s+de\s+cambio/i,
          /\bfidc\b|\bfip\b|\bfii\b|securitizadora|gestora\s+de\s+recursos|asset\s+management/i,
          /corretora|distribuidora\s+de\s+titulos|titulos\s+e\s+valores\s+mobiliarios|\bctvm\b|\bdtvm\b/i,
          /banco\s|financeira|credito\s+e\s+investimento|investimentos\s+ltda|holding|participacoes/i,
          /consorcio|seguradora|previdencia|capitalizacao|criptomoeda|cripto\b|trading\s+de/i,
        ],
      },
      {
        // "Lojas de Produtos Naturais" — a palavra "natural" aparece em muitos setores
        match: /produtos naturais|loja natural|emporio natural|produtos organicos|naturais/,
        blocks: [
          /\bgas\s+natural\b|\bgnv\b|petroleo|combustivel|posto\s+de\s+gasolina|energia\s+natural/i,
          /pedra[s]?\s+natur|marmore|granito|marmoraria|mineracao|extracao\s+mineral|areia|britagem/i,
          /recursos\s+naturais|ciencias\s+naturais|reserva\s+natural|parque\s+natural|meio\s+ambiente|ambiental|reflorestamento|saneamento/i,
          /fibra[s]?\s+natur|borracha\s+natural|latex|madeira|couro\s+natur|textil|malharia|confec|tecelagem|acessorios|bijuteria|calcados/i,
          /cabelo[s]?\s+natur|peruca|megahair|mega\s+hair|unha|salao\s+de\s+beleza|barbearia|estetica|spa\b|massagem/i,
          /agua\s+mineral|envasadora|engarrafadora/i,
          /piscina|paisagismo|jardinagem|floricultura|\bgrama\b|gramado|\bpet\b|petshop|pet\s+shop|veterinar|racao/i,
          /academia|clinica|consultorio|hospital|laboratorio\s+de\s+analises|odontolog|fisioterap|psicolog/i,
          /escola|colegio|creche|curso|faculdade|universidade|treinamento/i,
          /construtora|imobiliaria|incorporadora|transportadora|condominio|engenharia|arquitetura|limpeza\s+predial/i,
          /gestora\s+de\s+recursos|fundo[s]?\s+de\s+investimento|holding|participacoes|corretora|seguros/i,
          /funeraria|turismo|hotel|pousada|midia|publicidade|software|tecnologia\s+da\s+informacao/i,
        ],
      },
    ];
    // Alguns caminhos não marcam c._segment; use também os segmentos pesquisados.
    const searchedSegNorm = segments
      .map((s: string) => normalizeText(String(s)).toLowerCase())
      .join(' | ');
    // CNAEs financeiros (64xx/65xx/66xx) nunca são mercados/mercearias
    const isMercadoSegmentSearch = segments.some((s: string) =>
      /mercad|mercearia/.test(normalizeText(s).toLowerCase())
    );
    const beforeSegNeg = allCompanies.length;
    allCompanies = allCompanies.filter((c: any) => {
      const segNorm = ((c._segment || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() + ' | ' + searchedSegNorm);
      const hay = `${c._nfNorm || ''} ${c._rsNorm || ''}`;
      if (isMercadoSegmentSearch || /mercad|mercearia/.test(segNorm)) {
        const cnaeP = String(c.cnae_principal || c.cnaePrincipal || '').replace(/\D/g, '');
        if (/^(64|65|66)/.test(cnaeP)) return false;
      }
      for (const rule of SEGMENT_NEGATIVE_PATTERNS) {
        if (!rule.match.test(segNorm)) continue;
        if (rule.blocks.some(rx => rx.test(hay))) return false;
      }
      return true;
    });

    if (beforeSegNeg !== allCompanies.length) {
      console.log(`⛔ Filtro negativo por segmento: ${beforeSegNeg} → ${allCompanies.length}`);
    }

    // ===== GRANDES REDES DE SUPERMERCADOS: retornar apenas 1 empresa (sede) por rede =====
    const isGrandesRedesSearch = segments.some((s: string) =>
      normalizeText(String(s)).toLowerCase().includes('grandes redes de supermercados')
    );
    if (isGrandesRedesSearch) {
      const CHAIN_BRANDS: { key: string; rx: RegExp }[] = [
        { key: 'zaffari', rx: /\b(zaffari|bourbon)\b/ },
        { key: 'stok center', rx: /\bstok\s*center\b/ },
        { key: 'unidasul', rx: /\b(unidasul|rissul|macromix)\b/ },
        { key: 'andreazza', rx: /\bandreazza\b/ },
        { key: 'imec', rx: /\bimec\b/ },
        { key: 'asun', rx: /\basun\b/ },
        { key: 'master', rx: /\bmaster\b/ },
        { key: 'peruzzo', rx: /\bperuzzo\b/ },
        { key: 'libraga brandao', rx: /\b(libraga|rancho atacadista|rede vivo)\b/ },
        { key: 'guanabara', rx: /\bguanabara\b/ },
        { key: 'nicolini', rx: /\bnicolini\b/ },
        { key: 'fort atacadista', rx: /\bfort[e]?\s*atacadista\b/ },
        { key: 'atacadao', rx: /\batacadao\b/ },
        { key: 'carrefour', rx: /\bcarrefour\b/ },
        { key: 'sams club', rx: /\bsam'?s\s*club\b/ },
        { key: 'bistek', rx: /\bbistek\b/ },
        { key: 'passarela', rx: /\b(passarela|via atacadista)\b/ },
        { key: 'baklizi', rx: /\bbaklizi\b/ },
        { key: 'cotripal', rx: /\bcotripal\b/ },
        { key: 'rede super', rx: /\brede\s*super\b/ },
      ];
      const scoreOf = (c: any) => {
        let s = 0;
        if ((c.matriz_filial || '').toUpperCase() === 'MATRIZ') s += 100;
        if ((c.telefone_1 || c.telefone_2 || '').trim()) s += 20;
        if ((c.email || '').trim()) s += 10;
        if (Number(c.capital_social || 0) > 0) s += 5;
        return s;
      };
      const best = new Map<string, any>();
      for (const c of allCompanies) {
        const hay = normalizeText(`${c.nome_fantasia || ''} ${c.razao_social || ''}`).toLowerCase();
        const brand = CHAIN_BRANDS.find(b => b.rx.test(hay));
        if (!brand) continue;
        const cur = best.get(brand.key);
        if (!cur || scoreOf(c) > scoreOf(cur)) best.set(brand.key, c);
      }
      const beforeChains = allCompanies.length;
      allCompanies = Array.from(best.values());
      console.log(`🏢 Grandes Redes: ${beforeChains} → ${allCompanies.length} (1 sede por rede)`);
    }



    // ===== SOFT TIMEOUT CHECK: if near timeout after dedup, skip heavy filters and go straight to lead transform =====
    if (isNearSoftTimeout()) {
      console.log(`⚠️ NEAR TIMEOUT after dedup — skipping relevance filters, transforming ${allCompanies.length} leads directly`);
      const cappedForTransform = allCompanies.length > 10_000 ? allCompanies.slice(0, 10_000) : allCompanies;
      const quickLeads = buildQuickLeads(cappedForTransform);
      if (quickLeads.length > 0) {
        return new Response(JSON.stringify({ leads: quickLeads, partial: true }), {
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // ===== MODA INFANTIL: WHITELIST approach — require fashion/clothing indicator =====
    // The word "infantil" alone is too generic (matches schools, clinics, buffets, salons, etc.)
    // Instead of blacklisting, we REQUIRE a positive fashion/clothing signal in name OR CNAE.
    const hasModaInfantilSegment = segments.some((s: string) => {
      const n = normalizeText(s).toLowerCase();
      return n.includes('moda infantil') || n.includes('roupas infantis') || n.includes('artigos para bebe');
    });
    if (hasModaInfantilSegment) {
      const beforeModaFilter = allCompanies.length;
      // STRONG fashion indicators — these alone are sufficient to accept a company
      const strongFashionIndicators = [
        'moda', 'roupa', 'roupas', 'roupinha', 'roupinhas', 'vestido', 'vestuario', 'vestuário',
        'confeccao', 'confecção', 'confeccoes', 'confecções', 'calcado', 'calçado', 'calcados', 'calçados',
        'sapatinho', 'sapato', 'tenis', 'tênis', 'enxoval', 'enxovais',
        'fashion', 'wear', 'boutique', 'butique',
        'magazine', 'magazin', 'brechó', 'brecho', 'bazar', 'outlet',
        'lingerie', 'meias', 'pijama', 'pijamas', 'camiseta', 'camisetas',
        'jeans', 'malha', 'malharia', 'tricot', 'trico', 'tricô',
        'gestante', 'gestantes', 'maternidade', 'recem nascido', 'recém nascido',
        'loja infantil', 'uniforme', 'farda',
        'atacado de roupas', 'atacado infantil', 'tecido', 'tecidos', 'aviamento',
      ];
      // WEAK indicators — only valid if PRIMARY CNAE is NOT from a non-fashion sector
      const weakFashionIndicators = [
        'baby', 'kids', 'bebe', 'bebê', 'nenem', 'nenê',
        'shop', 'store', 'fantasia', 'fantasias',
      ];
      // CNAE codes that DEFINITELY indicate clothing/fashion
      const fashionCnaes = [
        '4781', // vestuário e acessórios
        '4782', // calçados
        '1412', // confecção de vestuário
        '1411', // confecção de roupas íntimas
        '4763', // artigos de armarinho e vestuário
        '4755', // artigos de cama, mesa, enxoval
        '1413', // confecção de roupas profissionais
        '4785', // artigos usados (brechós)
      ];
      // CNAE codes that are CLEARLY not fashion — if primary CNAE matches, reject
      const nonFashionPrimaryCnaes = [
        '8511', '8512', '8513', '8520', '8531', '8532', '8533', '8541', '8542', '8550', '8591', '8592', '8593', '8599', // educação
        '8610', '8621', '8622', '8630', '8640', '8650', '8660', '8690', // saúde
        '9602', '9601', // cabeleireiros, lavanderias
        '8230', // organização de feiras/festas
        '9329', '9321', '9311', '9312', '9313', '9319', // esportes, recreação
        '8711', '8712', '8720', '8730', // assistência social
        '6911', '6912', '6920', // atividades jurídicas/contábeis
        '7111', '7112', '7120', // engenharia/arquitetura
        '8650', // fonoaudiologia, fisioterapia, terapia ocupacional
      ];
      allCompanies = allCompanies.filter(c => {
        if (c._viaCnae) return true;
        const seg = normalizeText(c._segment || '').toLowerCase();
        if (!seg.includes('moda infantil') && !seg.includes('roupas infantis') && !seg.includes('artigos para bebe')) return true;
        
        const nameText = c._nameText || `${(c.nome_fantasia||'').toLowerCase()} ${(c.razao_social||'').toLowerCase()}`;
        const primaryCnae = (c.cnae_principal || c.cnaePrincipal || '').toString().substring(0, 4);
        const cnaeSecundaria = (c.cnae_secundaria || c.cnaeSecundaria || '').toString();
        const allCnaesText = `${c.cnae_principal || c.cnaePrincipal || ''} ${cnaeSecundaria}`;
        
        // REJECT immediately if primary CNAE is clearly non-fashion
        const isNonFashionPrimary = nonFashionPrimaryCnaes.some(code => primaryCnae.startsWith(code.substring(0, 4)));
        
        // Check 1: Strong fashion indicator in name — accept unless primary CNAE is non-fashion
        const hasStrongFashionName = strongFashionIndicators.some(ind => nameText.includes(ind));
        if (hasStrongFashionName && !isNonFashionPrimary) return true;
        
        // Check 2: Fashion CNAE (primary or secondary) — always accept
        const hasFashionCnae = fashionCnaes.some(code => allCnaesText.includes(code));
        if (hasFashionCnae && !isNonFashionPrimary) return true;
        
        // Check 3: CNAE description mentions clothing — accept unless non-fashion primary
        const descCnae = normalizeText(c.descricao_cnae || c.descricaoCnae || '').toLowerCase();
        const hasFashionCnaeDesc = descCnae.includes('vestuario') || descCnae.includes('confeccao') || 
          descCnae.includes('calcado') || descCnae.includes('roupa') ||
          descCnae.includes('textil') || descCnae.includes('malha');
        if (hasFashionCnaeDesc) return true;
        
        // Check 4: Weak indicator + NOT non-fashion primary
        const hasWeakFashionName = weakFashionIndicators.some(ind => nameText.includes(ind));
        if (hasWeakFashionName && !isNonFashionPrimary) {
          // Weak indicator is only valid with a supporting fashion CNAE (any position)
          if (hasFashionCnae) return true;
          // Or if primary CNAE is generic retail (4789 = outros produtos)
          if (primaryCnae === '4789') return true;
        }
        
        // No reliable fashion signal — reject
        return false;
      });
      console.log(`👶 Moda Infantil whitelist filter: ${allCompanies.length} (removed ${beforeModaFilter - allCompanies.length} non-fashion companies)`);
    }

    // ===== POST-RELEVANCE: Filter out person-named CPFs and cross-segment contamination =====
    {
      const beforePostFilter = allCompanies.length;
      allCompanies = allCompanies.filter(c => {
        const nameText = c._nameText || '';
        const seg = (c._segment || '').toLowerCase();

        // 1. Filter CPF-format names (XX.XXX.XXX pattern = person, not a company)
        //    These are individuals whose surname matches a search term (e.g. surname "Tinta")
        const isCpfName = /^\d{2}\.\d{3}\.\d{3}\s/.test((c.nome_fantasia || '').trim()) || 
                          /^\d{2}\.\d{3}\.\d{3}\s/.test((c.razao_social || '').trim());
        if (isCpfName && !c._toiletPaperVerified) return false;

        // 2. For TINTAS segment: exclude non-paint businesses
        if (seg.includes('tinta')) {
          const nonPaintTerms = ['fisioterapia', 'fisioterapeuta', 'eletrica', 'hidraulica', 
            'advocacia', 'odontolog', 'clinica', 'hospital', 'escola', 'colegio', 'igreja',
            'contabil', 'contabilidade', 'mecanica', 'auto peca', 'autopeca'];
          if (nonPaintTerms.some(t => nameText.includes(t))) return false;
        }

        // 3. For SUPERMERCADOS: exclude "atacadao/atacarejo" that are clearly non-food
        if (seg.includes('supermercado') || seg.includes('mercado') || seg.includes('mercearia')) {
          const nonFoodIndicators = ['madeira', 'vidro', 'vidros', 'motos', 'moto ', 'home center',
            'construcao', 'automotiv', 'auto center', 'mecanica', 'oficina', 'polpa', 'frios',
            'eletric', 'informatica', 'celular', 'tintas', 'ferragens', 'roupas', 'calcados',
            'piscina', 'pet ', 'racao', 'saber', 'escola', 'educac'];
          const nfLocal = (c.nome_fantasia || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          const rsLocal = (c.razao_social || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          const isAtacadoBrand = nfLocal.includes('atacadao s.a') || nfLocal.includes('atacadao s a') || rsLocal.includes('atacadao s.a');
          if (!isAtacadoBrand) {
            const hasNonFoodInName = nonFoodIndicators.some(t => nameText.includes(t));
            // Only exclude if it's NOT a known supermarket chain
            const knownChains = ['supermercado', 'supermarket', 'mercado', 'mercearia', 'hiper', 'bodegao'];
            const isKnownChain = knownChains.some(ch => nameText.includes(ch));
            if (hasNonFoodInName && !isKnownChain) return false;
          }
        }

        // 4. For ARTIGOS PARA BEBÊ: exclude non-retail (editora, beleza/bem-estar)
        if (seg.includes('bebe') || seg.includes('infantil')) {
          const nonBabyTerms = ['editora', 'grafica', 'beleza e bem-estar', 'bem-estar',
            'contabilidade', 'advocacia', 'construtora', 'engenharia'];
          if (nonBabyTerms.some(t => nameText.includes(t))) return false;
        }

        // 5. For AUTO ELÉTRICAS: exclude non-auto businesses
        if (seg.includes('auto eletrica') || seg.includes('autopeca')) {
          const nonAutoTerms = ['construtora', 'construcao', 'empreiteira', 'engenharia',
            'advocacia', 'contabil', 'escola', 'colegio'];
          if (nonAutoTerms.some(t => nameText.includes(t))) return false;
        }

        // 6. For MANUTENÇÃO INDUSTRIAL: exclude pure transport companies
        if (seg.includes('manutencao industrial')) {
          const nonMaintTerms = ['transportes', 'transportadora', 'logistica'];
          // Only exclude if name has NO maintenance/industrial indicator
          const hasMaintIndicator = nameText.includes('manutencao') || nameText.includes('industrial') || 
            nameText.includes('montagem') || nameText.includes('servico');
          if (!hasMaintIndicator && nonMaintTerms.some(t => nameText.includes(t))) return false;
        }

        // 7. For HOSPITAIS (and pronto-atendimentos): name MUST contain a hospital anchor.
        // Prevents false positives like "Casa de Carnes Santa Rita" being matched via 'santa'.
        const isHospitalSeg =
          seg === 'hospitais' ||
          seg === 'hospitais e pronto-atendimentos' ||
          seg === 'upas e prontos-socorros' ||
          seg === 'maternidades';
        if (isHospitalSeg && !c._viaCnae) {
          const hospitalAnchors = [
            'hospital', 'hospitais', 'hospitalar',
            'santa casa', 'casa de saude', 'casa de saúde',
            'pronto socorro', 'pronto-socorro',
            'pronto atendimento', 'pronto-atendimento',
            'upa ', ' upa', 'unidade de pronto',
            'maternidade', 'materno infantil',
            'hps ', ' hps',
          ];
          const hasAnchor = hospitalAnchors.some(a => nameText.includes(a));
          if (!hasAnchor) return false;

          // Hard exclusion of obvious off-topic businesses
          const hospitalOffTopic = [
            'acougue', 'açougue', 'frigorif', 'casa de carne', 'casa de carnes',
            'mercado', 'mercearia', 'padaria', 'restaurante', 'pizzaria',
            'lanchonete', 'churrascaria', 'sorveteria', 'confeitaria',
            'auto peca', 'autopeca', 'oficina', 'mecanica',
            'construtora', 'transportadora', 'transportes',
          ];
          if (hospitalOffTopic.some(t => nameText.includes(t))) return false;
        }

        return true;
      });
      console.log(`🧹 Post-relevance cleanup: ${allCompanies.length} (removed ${beforePostFilter - allCompanies.length} inconsistent results)`);
    }


    // ===== STRICT RELEVANCE FILTER FOR DISTRIBUTORS =====
    // When searching for "distribuidores/distribuidoras", ensure companies are:
    // 1) Actually distributors (not retail shops, restaurants, etc.)
    // 2) In the correct product segment (not a construction distributor when searching for food)
    const distributorSegments = segments.filter((s: string) => {
      const lower = s.toLowerCase();
      return lower.includes('distribuidor') || lower.includes('distribuidora');
    });

    if (distributorSegments.length > 0) {
      const distributorKeywords = [
        'distribui', 'distribuidor', 'distribuidora', 'distribuicao', 'distribuição',
        'atacado', 'atacadista', 'atacadão', 'atacadao',
        'representac', 'representante', 'representação',
        'revenda', 'revendedor',
        'importador', 'importadora',
        'exportador', 'exportadora',
        'trading', 'supply',
        'logistic', 'logística',
        'deposito', 'depósito',
        'comercio de ferro', 'comercio de aco',
        'comercio de material', 'comercio de materiais',
        'comercial de material', 'comercial de materiais',
        'comercio de construcao', 'comercio de construção',
        'home center', 'centro de construcao',
        'materiais de construcao', 'material de construcao',
        'materiais para construcao', 'material para construcao',
      ];

      // Build product-specific keywords per distributor segment
      const segmentProductKeywords: { [seg: string]: string[] } = {};
      for (const ds of distributorSegments) {
        const lower = ds.toLowerCase();
        // Extract product from "distribuidores de X" or "distribuidoras de X"
        const match = lower.match(/distribuidora?e?s?\s+de\s+(.+)/);
        if (match) {
          const product = match[1].trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          // Generate product keywords
          const productKws: string[] = [product];
          // Add singular
          if (product.endsWith('s') && product.length > 4) productKws.push(product.slice(0, -1));
          if (product.endsWith('es') && product.length > 5) productKws.push(product.slice(0, -2));
          // Map common product categories to broader terms
          const productMap: { [k: string]: string[] } = {
            'alimentos': ['aliment', 'alimentic', 'comestiv', 'generos alimenticios', 'produtos alimenticios', 'mercearia', 'cereais', 'secos e molhados'],
            'bebidas': ['bebida', 'refrigerante', 'cerveja', 'agua mineral', 'suco', 'drink'],
            'frios': ['frios', 'embutido', 'laticinio', 'queijo', 'presunto', 'salsicha', 'frigorific'],
            'congelados': ['congelado', 'congela', 'frigorifico', 'alimento congelado', 'sorvete', 'polpa'],
            'carnes': ['carne', 'bovina', 'suina', 'frango', 'frigorifico', 'charque', 'proteina animal'],
            'queijos': ['queijo', 'laticinio', 'laticio', 'laticinios'],
            'sorvetes': ['sorvete', 'gelato', 'picole'],
            'acai': ['acai', 'açai'],
            'ovos': ['ovo', 'ovos', 'granja'],
            'polpas de frutas': ['polpa', 'fruta', 'suco'],
            'doces': ['doce', 'bala', 'guloseima', 'chocolate', 'bombom', 'confeito'],
            'embutidos': ['embutido', 'linguica', 'salsicha', 'presunto', 'frios'],
            'food service': ['food service', 'alimentacao', 'refeicao', 'restaurante'],
            'material hospitalar': ['hospitalar', 'medico', 'saude', 'cirurgico'],
            'produtos hospitalares': ['hospitalar', 'medico', 'saude'],
            'embalagens': ['embalagem', 'embalagens', 'descartav'],
            'gases industriais': ['gas', 'gases', 'oxigenio', 'acetileno'],
            'agua': ['agua', 'mineral', 'bebida'],
            'refrigerantes': ['refrigerante', 'bebida', 'suco'],
            'cervejas': ['cerveja', 'bebida', 'chopp'],
            'racao animal': ['racao', 'pet', 'animal', 'nutricao animal'],
            'eletronicos': ['eletronico', 'informatica', 'tecnologia'],
            'autopeças': ['autopeca', 'auto peca', 'automotiv', 'veiculo'],
            'aco e ferro': ['aco', 'ferro', 'siderurg', 'metalon', 'vergalh', 'chapa', 'perfil metalic', 'tubos de aco', 'barras de aco', 'metalurgic', 'ferragens'],
            'aco': ['aco', 'ferro', 'siderurg', 'metalon', 'vergalh', 'chapa', 'perfil metalic', 'metalurgic'],
            'ferro': ['ferro', 'aco', 'siderurg', 'metalon', 'vergalh', 'metalurgic', 'ferragens'],
            'material de construcao': ['construcao', 'construcoes', 'materiais', 'material', 'cimento', 'argamassa', 'ferragens', 'ferro', 'aco', 'telha', 'tijolo', 'areia', 'brita', 'cal', 'gesso', 'drywall', 'madeira', 'piso', 'revestimento', 'azulejo', 'porcelanato', 'ceramica', 'hidraulic', 'eletric', 'tintas', 'acabamento', 'esquadria', 'vidro', 'marmore', 'granito', 'aluminio', 'tubos', 'conexoes', 'obra'],
            'materiais de construcao': ['construcao', 'construcoes', 'materiais', 'material', 'cimento', 'argamassa', 'ferragens', 'ferro', 'aco', 'telha', 'tijolo', 'areia', 'brita', 'cal', 'gesso', 'drywall', 'madeira', 'piso', 'revestimento', 'azulejo', 'porcelanato', 'ceramica', 'hidraulic', 'eletric', 'tintas', 'acabamento', 'esquadria', 'vidro', 'marmore', 'granito', 'aluminio', 'tubos', 'conexoes', 'obra'],
            'material eletrico': ['eletric', 'eletro', 'fios', 'cabos', 'disjuntor', 'tomada', 'iluminacao', 'lampada', 'led', 'painel eletrico', 'quadro eletrico', 'conduite', 'eletroduto'],
            'materiais eletricos': ['eletric', 'eletro', 'fios', 'cabos', 'disjuntor', 'tomada', 'iluminacao', 'lampada', 'led', 'painel eletrico', 'quadro eletrico', 'conduite', 'eletroduto'],
            'material de escritorio': ['escritorio', 'papelaria', 'papel', 'caneta', 'impressora', 'toner', 'cartuchos', 'suprimentos', 'office'],
            'materiais de escritorio': ['escritorio', 'papelaria', 'papel', 'caneta', 'impressora', 'toner', 'cartuchos', 'suprimentos', 'office'],
            'material de limpeza': ['limpeza', 'higiene', 'quimic', 'detergente', 'desinfetante', 'sabao', 'produto de limpeza', 'descartav'],
            'materiais de limpeza': ['limpeza', 'higiene', 'quimic', 'detergente', 'desinfetante', 'sabao', 'produto de limpeza', 'descartav'],
            'cosmeticos': ['cosmetic', 'beleza', 'perfum', 'maquiagem', 'capilar', 'cabelo', 'estetica', 'skincare', 'pele'],
            'perfumaria': ['perfum', 'cosmetic', 'beleza', 'fragrancia', 'essencia'],
            'medicamentos': ['medicament', 'farmac', 'remedio', 'droga', 'farmaceutic', 'saude'],
            'produtos quimicos': ['quimic', 'reagente', 'solvente', 'acido', 'base', 'produto quimico'],
            'pecas automotivas': ['autopeca', 'auto peca', 'automotiv', 'veiculo', 'peca', 'motor', 'freio', 'suspensao'],
          };
          const normalizedProduct = product.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          const mapped = productMap[normalizedProduct] || productMap[product];
          if (mapped) productKws.push(...mapped);
          segmentProductKeywords[lower] = productKws;
        }
      }

      const beforeDistFilter = allCompanies.length;
      const distSnapshot = allCompanies;
      allCompanies = allCompanies.filter(c => {
        const seg = (c._segment || '').toLowerCase();
        const segNorm = seg.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        // Only apply strict filter to distributor segments
        if (!segNorm.includes('distribuidor') && !segNorm.includes('distribuidora')) return true;
        // "Distribuidoras Agropecuárias": bypass do filtro estrito de distribuidor
        // (retorna todas que vieram da busca por termo + CNAE agro). Filtros de qualidade
        // ficam a cargo dos passos seguintes.
        if (segNorm.includes('agropecuar')) {
          return true;
        }
        // Results found via official CNAE code always pass distributor filter (other segments)
        if (c._viaCnae) return true;


        const nf = normalizeText(c.nome_fantasia || '').toLowerCase();
        const rs = normalizeText(c.razao_social || '').toLowerCase();
        const combined = `${nf} ${rs}`;

        // Step 1: Must be a distributor/atacadista
        const isDistributor = distributorKeywords.some(kw => combined.includes(kw));
        if (!isDistributor) return false;

        // Step 2: Must match the product segment in name or razao_social
        const productKws = segmentProductKeywords[seg];
        if (productKws && productKws.length > 0) {
          return productKws.some(pk => combined.includes(pk));
        }

        return true;
      });
      // 🩹 Fallback: se filtro estrito zerou tudo, mas havia resultados antes,
      // mantém apenas as empresas que tenham PELO MENOS o indicador de distribuidor.
      if (allCompanies.length === 0 && beforeDistFilter > 0) {
        console.log(`⚠️ Distributor strict zeroed results — relaxing to indicator-only`);
        allCompanies = distSnapshot.filter(c => {
          if (isSeatingIndustrySegment(c._segment || '')) return matchesSeatingIndustryName(c);
          if (isToiletPaperSegment(c._segment || '')) return matchesToiletPaperSegment(c);
          if (c._viaCnae) return true;
          const seg = (c._segment || '').toLowerCase();
          if (!seg.includes('distribuidor') && !seg.includes('distribuidora')) return true;
          const combined = `${normalizeText(c.nome_fantasia || '').toLowerCase()} ${normalizeText(c.razao_social || '').toLowerCase()}`;
          return distributorKeywords.some(kw => combined.includes(kw));
        });
      }
      console.log(`🔍 Distributor strict filter: ${allCompanies.length} (removed ${beforeDistFilter - allCompanies.length} non-matching distributors)`);
    }


    // ===== STRICT INDUSTRY RELEVANCE FILTER =====
    // When searching for "indústrias de X" or "fábricas de X", ensure companies are actual factories/industries
    // EXCEPTION: "Fábricas de Cerveja Artesanal" — cervejarias are known by "cervejaria" not "fábrica"
    const industrySegments = segments.filter((s: string) => {
      const lower = s.toLowerCase();
      if (lower.includes('cerveja artesanal') || lower.includes('cervejaria')) return false; // skip industry filter
      if (lower.includes('gelo') && lower.includes('fabrica')) return false; // "fábricas de gelo" — use name only
      if (lower.includes('pao de queijo') || lower.includes('pão de queijo')) return false; // pão de queijo
      if (lower.includes('salgados congelados')) return false; // salgados
      return lower.includes('indústria') || lower.includes('industria') || lower.includes('fábrica') || lower.includes('fabrica');
    });

    if (industrySegments.length > 0) {
      const industryKeywords = [
        'industria', 'indústria', 'industrial', 'fabrica', 'fábrica', 'fabricante', 'fabricação', 'fabricacao',
        'manufatura', 'producao', 'produção', 'transformacao', 'transformação',
        'usina', 'envasador', 'processament', 'beneficiament',
      ];

      const industryProductKeywords: { [seg: string]: string[] } = {};
      for (const is2 of industrySegments) {
        const lower = is2.toLowerCase();
        const match = lower.match(/(?:ind[uú]strias?|f[aá]bricas?|fabricantes?)\s+de\s+(.+)/);
        if (match) {
          const product = match[1].trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          const productKws: string[] = [product];
          if (product.endsWith('s') && product.length > 4) productKws.push(product.slice(0, -1));
          if (product.endsWith('es') && product.length > 5) productKws.push(product.slice(0, -2));
          const industryProductMap: { [k: string]: string[] } = {
            'chocolates': ['chocolate', 'cacau', 'bombom', 'trufa', 'achocolatado', 'cobertura', 'confeit'],
            'barrinhas de cereal': ['barrinha', 'barra de cereal', 'barra proteica', 'barra energetica', 'cereal', 'granola', 'snack'],
            'barrinhas': ['barrinha', 'barra', 'cereal', 'proteica', 'energetica'],
            'alimentos': ['aliment', 'alimentic', 'comestiv'],
            'alimentos congelados': ['congelado', 'congela', 'frigorifico'],
            'biscoitos': ['biscoito', 'bolacha', 'wafer'],
            'cosmeticos': ['cosmetico', 'beleza', 'higiene'],
            'bebidas': ['bebida', 'refrigerante', 'cerveja', 'suco', 'agua'],
            'embalagens': ['embalagem', 'embalagens'],
            'moveis': ['movel', 'moveis', 'mobilia'],
            'tintas': ['tinta', 'verniz', 'revestimento'],
            'calcados': ['calcado', 'sapato', 'tenis'],
            'plasticos': ['plastico', 'injecao', 'sopro'],
            'laticinios': ['laticinio', 'leite', 'queijo', 'iogurte'],
            'pao de queijo': ['pao de queijo'],
            'racao animal': ['racao', 'nutricao animal', 'pet'],
            'produtos de limpeza': ['limpeza', 'detergente', 'desinfetante'],
            'estofados': ['estofad', 'sofa', 'sofá', 'poltrona', 'cadeira', 'movel', 'moveis', 'tapecar', 'espuma'],
            'colchoes': ['colchao', 'colchão', 'colchoes', 'colchões', 'cama', 'box', 'espuma', 'ortopedico'],
            'texteis': ['textil', 'têxtil', 'tecelagem', 'fiacao', 'fiação', 'tecido', 'malha', 'algodao'],
            'construcao metalica': ['metalic', 'estrutura', 'galpao', 'aco', 'aço', 'solda', 'serralheria', 'steel'],
          };
          const mapped = industryProductMap[product];
          if (mapped) productKws.push(...mapped);
          industryProductKeywords[lower] = productKws;
        }
      }

      const beforeIndustryFilter = allCompanies.length;
      const indSnapshot = allCompanies;
      allCompanies = allCompanies.filter(c => {
        if (isSeatingIndustrySegment(c._segment || '')) return matchesSeatingIndustryName(c);
          if (isToiletPaperSegment(c._segment || '')) return matchesToiletPaperSegment(c);
        if (c._viaCnae) return true;
        const seg = (c._segment || '').toLowerCase();
        const isIndustrySeg = seg.includes('industria') || seg.includes('indústria') || seg.includes('fabrica') || seg.includes('fábrica');
        if (!isIndustrySeg) return true;

        const combined = c._nameText || '';

        // Must match the product segment in name
        const productKws = industryProductKeywords[seg];
        if (productKws && productKws.length > 0) {
          const hasProductMatch = productKws.some(pk => combined.includes(pk));
          if (!hasProductMatch) return false;
        }

        // Accept if company has industry indicator OR has the product keyword prominently
        const isIndustry = industryKeywords.some(kw => combined.includes(kw));
        if (isIndustry) return true;

        if (productKws && productKws.length > 0) {
          return productKws.some(pk => combined.includes(pk));
        }

        return false;
      });
      // 🩹 Fallback: se filtro estrito zerou tudo, relaxa para "tem indicador de indústria/fábrica"
      if (allCompanies.length === 0 && beforeIndustryFilter > 0) {
        console.log(`⚠️ Industry strict zeroed results — relaxing to indicator-only`);
        allCompanies = indSnapshot.filter(c => {
          if (isSeatingIndustrySegment(c._segment || '')) return matchesSeatingIndustryName(c);
          if (isToiletPaperSegment(c._segment || '')) return matchesToiletPaperSegment(c);
          if (c._viaCnae) return true;
          const seg = (c._segment || '').toLowerCase();
          const isIndustrySeg = seg.includes('industria') || seg.includes('indústria') || seg.includes('fabrica') || seg.includes('fábrica');
          if (!isIndustrySeg) return true;
          const combined = c._nameText || '';
          return industryKeywords.some(kw => combined.includes(kw));
        });
      }
      console.log(`🏭 Industry strict filter: ${allCompanies.length} (removed ${beforeIndustryFilter - allCompanies.length} non-matching industries)`);

    }

    // ===== STRICT UNIVERSAL RELEVANCE FILTER FOR ALL SEGMENTS =====
    // Ensures every result actually matches the segment type.
    // IMPORTANT: Only checks nome_fantasia and razao_social (the business NAME).
    // CNAE descriptions are IGNORED because they are too generic and cause false positives
    // (e.g. "comércio varejista" matches almost anything).
    {
      const beforeUniversalFilter = allCompanies.length;

      // Stop-words to ignore when checking term matches
      const stopWords = new Set(['para', 'com', 'das', 'dos', 'que', 'por', 'mais', 'uma', 'uns', 'como', 'nao', 'sem', 'loja', 'casa', 'comercio', 'comercial', 'ltda', 'eireli', 'empresa']);

      // Segments where we allow shorter keywords (3+ chars) like "cama", "lar"
      // because the niche vocabulary is inherently short
      const SHORT_KEYWORD_SEGMENTS = new Set([
        'lojas de cama, mesa e banho',
        'lojas de utilidades domésticas',
        'lojas de utilidades',
        'lojas de decoração',
        'lojas de colchões',
      ]);

      // Parse each search term into its significant words
      function parseTermWords(term: string, seg?: string): string[] {
        const normalized = term.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const minLen = seg && SHORT_KEYWORD_SEGMENTS.has(seg.toLowerCase()) ? 3 : 4;
        return normalized.split(/\s+/).filter(w => w.length >= minLen && !stopWords.has(w));
      }

      // For each segment, extract "core keywords" from ALL terms
      // so sub-niches (pizzaria, hamburgueria, sushi) are accepted in broad searches (Restaurantes)
      function extractCoreKeywords(seg: string): string[] {
        const terms = generateSearchTerms(seg);
        const minLen = SHORT_KEYWORD_SEGMENTS.has(seg.toLowerCase()) ? 3 : 4;
        const coreWords: string[] = [];
        for (const term of terms) {
          const normalized = term.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          const words = normalized.split(/\s+/).filter(w => w.length >= minLen && !stopWords.has(w));
          for (const w of words) {
            if (!coreWords.includes(w)) coreWords.push(w);
          }
        }
        return coreWords;
      }

      // For each segment, build core keywords and term word-sets
      const segCoreKeywordsMap = new Map<string, string[]>();
      const segTermSetsMap = new Map<string, string[][]>();
      for (const seg of segments) {
        const terms = generateSearchTerms(seg);
        const termSets = terms.map(t => parseTermWords(t, seg)).filter(ws => ws.length > 0);
        segTermSetsMap.set(seg.toLowerCase(), termSets);
        segCoreKeywordsMap.set(seg.toLowerCase(), extractCoreKeywords(seg));
      }

      // ============================================================
      // ===== SCORING PIPELINE — DISTRIBUIDORAS AGROPECUÁRIAS ======
      // ============================================================
      // Substitui os filtros baseados apenas em nome por um score
      // combinado (CNAE + descrição da atividade + nome + negativos).
      // Objetivo: priorizar precisão sobre quantidade e eliminar
      // falsos positivos (energia solar, tecnologia, consultorias etc.).
      const hasAgroSeg = segments.some((s: string) => {
        const n = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        return n.includes('agropecuar') || n.includes('agricol');
      });
      if (hasAgroSeg) {
        // CNAEs oficiais (peso alto)
        const AGRO_CNAES_PRINCIPAIS = new Set([
          '4683400', // Comércio atacadista de defensivos agrícolas, adubos, fertilizantes
          '4692300', // Com. atacadista de mercadorias em geral (alimentação animal, sementes)
          '4623101', // Animais vivos
          '4623102', // Couros, lãs, peles
          '4623103', // Algodão
          '4623109', // Alimentos para animais
          '4623199', // Matérias-primas agrícolas não especificadas
          '4623104', // Fumo em folha
          '4623105', // Cacau
          '4623107', // Café em grão
          '4623108', // Soja
        ]);
        // CNAEs que reduzem drasticamente o score (contexto errado)
        const AGRO_CNAES_NEGATIVOS = new Set([
          '3511500','3512300','3513100','3514000', // energia elétrica
          '6201500','6202300','6203100','6204000','6209100', // TI/software
          '7020400','7021000', // consultoria
          '7112000','7111100', // engenharia/arquitetura
          '6911701','6911702','6912500','6920601','6920602', // jurídico/contábil
          '6810201','6810202','6810203','6821801','6822600', // imobiliárias
          '4771701','4771702','4771703','4772500', // farmácias
          '7500100', // veterinária (clínica)
          '4753900', // eletrodomésticos
          '4930201','4930202','4930203','4930204', // transporte rodoviário
          '2122000', // Fabricação de medicamentos para uso veterinário (indústria, não distribuidora)
          '4693100', // Atacado de mercadorias em geral SEM predominância de insumos agropecuários
          '9511800', // Reparação e manutenção de computadores
          '4623106', // Sementes, flores, plantas e gramas (foco floricultura decorativa)
        ]);
        const AGRO_STRONG_WORDS = [
          'agropecuaria','agropecuária','agropecuarias','agropecuárias',
          'revenda agropecuaria','revenda agropecuária',
          'casa do produtor','casa do agricultor','casa do fazendeiro','casa do pecuarista',
          'insumos','defensivos','fertilizantes','sementes',
          'racao','ração','nutricao animal','nutrição animal',
          'agroveterinaria','agroveterinária',
          'comercio agricola','comércio agrícola','atacado agricola','atacado agrícola',
          'distribuidora agricola','distribuidora agrícola',
          'produtos agropecuarios','produtos agropecuários',
          'revenda agricola','revenda agrícola',
          'agro insumos','agroquimicos','agroquímicos',
          'casa rural','rural shop',
        ];
        const AGRO_WEAK_WORDS = [
          'agro','agronegocio','agronegócio','rural','campo','fazenda',
          'agrocenter','agrocentro','celeiro','cooperativa',
        ];
        // Palavras negativas por contexto (Agro + X = não é agropecuária)
        const AGRO_NEG_CONTEXT = [
          'solar','energia','fotovoltaic','tech','tecnologia','software','sistemas',
          'consultoria','engenharia','carbono','ambiental','automacao','automação',
          'logistica','logística','transporte','locacao','locação','locadora',
        ];
        // Blacklist geral (aplica-se independente de "agro")
        const AGRO_BLACKLIST = [
          'pet shop','petshop','clinica veterinaria','clínica veterinária',
          'consultoria','software','tecnologia','solar','fotovoltaica',
          'energia','engenharia','contabilidade','advocacia','imobiliaria','imobiliária',
          'representacoes','representações','representacao comercial','representação comercial',
          'marketing','informatica','informática','farmacia','farmácia',
          'papelaria','escola','restaurante','hotel','maquinas industriais','máquinas industriais',
          'carbono','ambiental','automacao','automação','logistica','logística','transportes',
        ];
        // Descrições de atividade compatíveis
        const AGRO_DESC_OK = [
          'agropecu','agricol','defensivo','fertilizant','sement','racao','ração',
          'insumo','veterinar','animal','pecuar','adubo','nutricao animal','nutrição animal',
        ];
        // Descrições de atividade incompatíveis
        const AGRO_DESC_BAD = [
          'energia eletrica','energia elétrica','solar','fotovoltaic',
          'software','tecnologia da informacao','tecnologia da informação',
          'consultoria em gestao','consultoria em gestão','engenharia',
          'juridic','contabil','contábil','imobiliar',
          'farmaceutic','farmacêutic','clinica veterinar','clínica veterinár',
          'locacao','locação','transporte','representacao','representação',
        ];

        const MIN_SCORE = 70;
        const norm = (s: string) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

        const scoreAgro = (c: any): { score: number; reasons: string[] } => {
          const reasons: string[] = [];
          let score = 0;
          const nf = norm(c.nome_fantasia || '');
          const rs = norm(c.razao_social || '');
          const nameText = `${nf} ${rs}`.trim();
          const cnaeP = String(c.cnae_principal || '').replace(/\D/g, '');
          const cnaeS = String(c.cnae_secundaria || '');
          const desc = norm(c.descricao_cnae || '');

          // CNAE principal
          if (AGRO_CNAES_PRINCIPAIS.has(cnaeP)) { score += 60; reasons.push(`✔ CNAE principal agro (${cnaeP})`); }
          else if (AGRO_CNAES_NEGATIVOS.has(cnaeP)) { score -= 80; reasons.push(`✖ CNAE principal incompatível (${cnaeP})`); }

          // CNAE secundário
          let hasSecAgro = false;
          for (const code of AGRO_CNAES_PRINCIPAIS) {
            if (cnaeS.includes(code)) { hasSecAgro = true; break; }
          }
          if (hasSecAgro) { score += 45; reasons.push('✔ CNAE secundário agro'); }

          // Descrição da atividade
          if (AGRO_DESC_OK.some(k => desc.includes(k))) { score += 35; reasons.push('✔ descrição da atividade compatível'); }
          if (AGRO_DESC_BAD.some(k => desc.includes(k))) { score -= 80; reasons.push('✖ descrição da atividade incompatível'); }

          // Nome — palavras fortes
          const strongHit = AGRO_STRONG_WORDS.find(w => nameText.includes(w));
          if (strongHit) { score += 20; reasons.push(`✔ nome forte "${strongHit}"`); }
          // Nome — palavras fracas
          const weakHit = AGRO_WEAK_WORDS.find(w => new RegExp(`(^|\\W)${w}(\\W|$)`).test(nameText));
          if (weakHit && !strongHit) { score += 10; reasons.push(`~ nome fraco "${weakHit}"`); }

          // Contexto negativo em nome (ex.: "Agro Solar", "Agro Tech")
          for (const neg of AGRO_NEG_CONTEXT) {
            if (nameText.includes(neg)) { score -= 60; reasons.push(`✖ contexto negativo em nome "${neg}"`); break; }
          }
          // Blacklist geral
          for (const bl of AGRO_BLACKLIST) {
            if (nameText.includes(bl)) { score -= 80; reasons.push(`✖ blacklist "${bl}"`); break; }
          }
          return { score, reasons };
        };

        const beforeAgro = allCompanies.length;
        let agroKept = 0;
        const kept: any[] = [];
        for (const c of allCompanies) {
          const seg = (c._segment || '').toLowerCase();
          const segN = seg.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
          const isAgroCompany = segN.includes('agropecuar') || segN.includes('agricol');
          if (!isAgroCompany) { kept.push(c); continue; }
          const { score, reasons } = scoreAgro(c);
          if (score >= MIN_SCORE) {
            c._agroScore = score;
            c._agroReasons = reasons;
            c._agroScored = true; // marca para pular filtros baseados só em nome
            kept.push(c);
            agroKept++;
          }
        }
        allCompanies = kept;
        console.log(`🌾 Agro scoring pipeline: ${agroKept} aprovados (score >= ${MIN_SCORE}) | antes=${beforeAgro} depois=${allCompanies.length}`);
      }

      // For distributor segments, the name MUST contain BOTH:
      // 1) A distributor indicator (distribuidora, distribuidor, atacado, atacadista, deposito, depósito, fornecedor)
      // 2) A product-specific keyword matching the segment type
      const distributorIndicators = ['distribuidora', 'distribuidor', 'distribuidores', 'distribuidoras', 'atacado', 'atacadista', 'deposito', 'depósito', 'fornecedor', 'fornecedora'];
      
      const distributorProductKeywords: Record<string, string[]> = {
        'frios': ['frio', 'frios', 'embutido', 'embutidos', 'presunto', 'mortadela', 'salame', 'salsicha', 'linguica', 'linguiça', 'bacon', 'queijo', 'queijos', 'laticinio', 'laticinios', 'laticínio', 'laticínios', 'iogurte', 'manteiga', 'margarina', 'leite', 'requeijao', 'requeijão', 'mussarela', 'muçarela', 'provolone', 'parmesao', 'parmesão', 'cheddar', 'cream cheese', 'nata', 'creme de leite'],
        'carnes': ['carne', 'carnes', 'frigorifico', 'frigorífico', 'boi', 'bovino', 'bovinos', 'suino', 'suíno', 'suinos', 'suínos', 'frango', 'aves', 'cortes', 'charque', 'jerked', 'picanha', 'alcatra', 'costela', 'acougue', 'açougue'],
        'bebidas': ['bebida', 'bebidas', 'cerveja', 'refrigerante', 'suco', 'agua', 'água', 'drink', 'drinks', 'vinho', 'destilado', 'energetico', 'energético', 'refri'],
        'congelados': ['congelado', 'congelados', 'frigorifico', 'frigorífico', 'frozen', 'gelo', 'sorvete'],
        'sorvetes': ['sorvete', 'sorvetes', 'gelato', 'picole', 'picolé', 'acai', 'açaí', 'frozen'],
        'acai': ['acai', 'açaí', 'polpa', 'polpas'],
        'polpas de frutas': ['polpa', 'polpas', 'fruta', 'frutas', 'suco', 'sucos'],
        'ovos': ['ovo', 'ovos', 'granja', 'galinha', 'caipira', 'poedeira'],
        'queijos': ['queijo', 'queijos', 'laticinio', 'laticinios', 'laticínio', 'laticínios', 'mussarela', 'provolone', 'parmesao', 'parmesão'],
        'peixes': ['peixe', 'peixes', 'pescado', 'pescados', 'frutos do mar', 'camarao', 'camarão', 'lagosta', 'bacalhau', 'tilapia', 'tilápia', 'salmao', 'salmão'],
        'embutidos': ['embutido', 'embutidos', 'linguica', 'linguiça', 'salsicha', 'presunto', 'mortadela', 'salame', 'bacon', 'frios'],
        'doces': ['doce', 'doces', 'bala', 'balas', 'chocolate', 'chocolates', 'bombom', 'bombons', 'pirulito', 'chiclete', 'guloseima', 'guloseimas', 'paçoca', 'pacoca', 'biscoito', 'wafer', 'confeitaria', 'salgadinho'],
        'chocolates': ['chocolate', 'chocolates', 'bombom', 'bombons', 'cacau', 'trufa', 'trufas'],
        'cosmeticos': ['cosmetico', 'cosmético', 'cosmeticos', 'cosméticos', 'beleza', 'maquiagem', 'perfume', 'perfumaria', 'capilar', 'cabelo', 'unha', 'esmalte', 'creme', 'hidratante', 'shampoo'],
        'perfumes': ['perfume', 'perfumes', 'perfumaria', 'fragrancia', 'fragrância', 'essencia', 'essência', 'colonia', 'colônia'],
        'higiene e limpeza': ['higiene', 'limpeza', 'detergente', 'sabao', 'sabão', 'desinfetante', 'papel higienico', 'papel higiênico', 'produto de limpeza', 'quimico', 'químico'],
        'material de construcao': ['construcao', 'construção', 'cimento', 'argamassa', 'tijolo', 'telha', 'areia', 'pedra', 'ferragem', 'obra'],
        'ferragens': ['ferragem', 'ferragens', 'parafuso', 'porca', 'arruela', 'chumbador', 'fixador', 'dobradica', 'dobradiça', 'trinco', 'fechadura'],
        'embalagens': ['embalagem', 'embalagens', 'descartavel', 'descartáveis', 'plastico', 'plástico', 'papelao', 'papelão', 'sacola', 'saco', 'caixa', 'bobina', 'filme', 'stretch'],
        'racao animal': ['racao', 'ração', 'racoes', 'rações', 'pet', 'animal', 'animais', 'agropecuaria', 'agropecuária', 'agropet'],
        'autopecas': ['autopeca', 'autopeça', 'autopecas', 'autopeças', 'peca automotiva', 'peça automotiva', 'pecas', 'peças', 'automotivo', 'automotiva', 'veiculo', 'veículo', 'carro', 'caminhao', 'caminhão', 'moto', 'filtro', 'oleo', 'óleo', 'lubrificante'],
        'aco e ferro': ['aco', 'aço', 'ferro', 'metalon', 'vergalhao', 'vergalhão', 'tubo', 'chapa', 'perfil', 'metalurgia', 'siderurgia', 'steel'],
        'alimentos': ['alimento', 'alimentos', 'alimenticio', 'alimentício', 'food', 'comida', 'genero', 'gênero', 'mantimento', 'cesta basica', 'cesta básica', 'mercearia', 'cereal', 'massa', 'molho', 'oleo', 'óleo'],
        'food service': ['food service', 'food', 'restaurante', 'padaria', 'bar', 'hotel', 'lanchonete', 'horeca', 'cozinha industrial', 'refeicao', 'refeição'],
        'agua': ['agua', 'água', 'mineral', 'galao', 'galão'],
        'refrigerantes': ['refrigerante', 'refrigerantes', 'refri', 'coca', 'guarana', 'guaraná', 'soda'],
        'cervejas': ['cerveja', 'cervejas', 'chopp', 'chope', 'artesanal', 'craft'],
        'gases industriais': ['gas', 'gás', 'gases', 'oxigenio', 'oxigênio', 'acetileno', 'argonio', 'argônio', 'nitrogenio', 'nitrogênio', 'hidrogenio', 'hidrogênio', 'co2', 'industrial'],
        'eletronicos': ['eletronico', 'eletrônico', 'eletronicos', 'eletrônicos', 'celular', 'smartphone', 'informatica', 'informática', 'computador', 'notebook', 'tablet', 'acessorio', 'acessório', 'tecnologia'],
        'combustiveis': ['combustivel', 'combustível', 'combustiveis', 'combustíveis', 'gasolina', 'diesel', 'etanol', 'gnv', 'posto', 'petroleo', 'petróleo'],
        'epi': ['epi', 'equipamento de protecao', 'equipamento de proteção', 'seguranca', 'segurança', 'luva', 'capacete', 'bota', 'oculos', 'óculos', 'mascara', 'máscara'],
        'material de escritorio': ['escritorio', 'escritório', 'papelaria', 'papel', 'caneta', 'impressora', 'toner', 'cartucho', 'material escolar'],
        'equipamentos medicos': ['medico', 'médico', 'hospitalar', 'hospital', 'saude', 'saúde', 'equipamento', 'aparelho', 'cirurgico', 'cirúrgico', 'clinica', 'clínica'],
        'utilidades domesticas': ['utilidade', 'utilidades', 'domestica', 'doméstica', 'domestico', 'doméstico', 'cozinha', 'panela', 'talher', 'prato', 'copo', 'balde', 'vassoura', 'pano'],
        'material hospitalar': ['hospitalar', 'hospital', 'medico', 'médico', 'insumo', 'descartavel', 'descartável', 'cirurgico', 'cirúrgico', 'saude', 'saúde', 'curativo', 'seringa', 'agulha', 'luva'],
        'produtos hospitalares': ['hospitalar', 'hospital', 'medico', 'médico', 'farmaceutico', 'farmacêutico', 'saude', 'saúde', 'insumo'],
        'material medico hospitalar': ['medico', 'médico', 'hospitalar', 'hospital', 'cirurgico', 'cirúrgico', 'ortopedico', 'ortopédico'],
        'produtos odontologicos': ['odontologico', 'odontológico', 'dental', 'dentista', 'dente', 'ortodontia', 'implante', 'protese', 'prótese'],
        'laticínios': ['laticinio', 'laticinios', 'laticínio', 'laticínios', 'queijo', 'leite', 'iogurte', 'manteiga', 'requeijao', 'requeijão', 'nata', 'creme'],
        'material eletrico': ['eletrico', 'elétrico', 'eletrica', 'elétrica', 'fio', 'cabo', 'disjuntor', 'tomada', 'interruptor', 'lampada', 'lâmpada', 'luminaria', 'luminária'],
        'madeiras': ['madeira', 'madeiras', 'compensado', 'mdf', 'osb', 'tábua', 'tabua', 'caibro', 'ripa', 'viga', 'sarrafo'],
        'papel': ['papel', 'papeis', 'papéis', 'celulose', 'bobina', 'sulfite', 'offset', 'kraft', 'reciclado'],
        'colchoes': ['colchao', 'colchão', 'colchoes', 'colchões', 'cama', 'box', 'espuma', 'ortopedico', 'ortopédico'],
        'suinos': ['suino', 'suíno', 'suinos', 'suínos', 'porco', 'leitao', 'leitão', 'pernil', 'lombo', 'costela suina'],
        'frango': ['frango', 'frangos', 'ave', 'aves', 'avicola', 'avícola', 'galinha', 'chester', 'peru'],
        'hortifruti': ['hortifruti', 'hortifrúti', 'hortifrutigranjeiro', 'fruta', 'frutas', 'verdura', 'verduras', 'legume', 'legumes', 'feira', 'ceasa', 'sacolao', 'sacolão'],
        'organicos': ['organico', 'orgânico', 'organicos', 'orgânicos', 'natural', 'naturais', 'integral', 'integrais', 'saudavel', 'saudável'],
        'carnes nobres': ['carne', 'carnes', 'nobre', 'nobres', 'angus', 'wagyu', 'prime', 'premium', 'maturada', 'dry aged', 'picanha', 'ancho', 'chorizo', 'tomahawk', 'rib eye'],
        'frutas tropicais': ['fruta', 'frutas', 'tropical', 'tropicais', 'manga', 'mamao', 'mamão', 'abacaxi', 'maracuja', 'maracujá', 'goiaba', 'acerola', 'caju'],
        'adubo': ['adubo', 'adubos', 'fertilizante', 'fertilizantes', 'substrato', 'terra', 'composto', 'npk', 'ureia', 'calcario', 'calcário', 'defensivo'],
        'pessegos': ['pessego', 'pêssego', 'pessegos', 'pêssegos', 'fruta', 'conserva'],
      };

      // Normalize segment to find product keywords
      function getDistributorProductType(seg: string): string[] | null {
        const segNorm = seg.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        // Try to match "distribuid* de X" pattern
        const match = segNorm.match(/distribuid\w+\s+(?:de\s+|para\s+)?(.+)/);
        if (!match) return null;
        const productType = match[1].trim();
        
        // Find matching product keywords
        for (const [key, keywords] of Object.entries(distributorProductKeywords)) {
          const keyNorm = key.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          if (productType.includes(keyNorm) || keyNorm.includes(productType)) {
            return keywords;
          }
        }
        // Fallback: use the product type words themselves
        const words = productType.split(/\s+/).filter(w => w.length >= 3);
        return words.length > 0 ? words : null;
      }

      // Apply distributor-specific filter BEFORE the universal filter
      // AGROPECUÁRIAS ficam FORA deste filtro (voltamos ao comportamento que trazia 150+ leads):
      // casa/loja agropecuária é o próprio lead-alvo, não precisa da palavra "distribuidor" no nome.
      const isDistributorSegment = segments.some((s: string) => {
        const norm = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (norm.includes('agropecuar') || norm.includes('agricol')) return false;
        return norm.includes('distribuid');
      });

      if (isDistributorSegment) {
        const beforeDistFilter = allCompanies.length;
        allCompanies = allCompanies.filter(c => {
          if (isToiletPaperSegment(c._segment || '')) return matchesToiletPaperSegment(c);
          if (c._viaCnae) return true;
          const seg = (c._segment || '').trim().toLowerCase();
          if (!seg.includes('distribuid')) return true;

          const productKeywords = getDistributorProductType(seg);
          if (!productKeywords) return true;

          const nameText = c._nameText || '';
          const descCnae = (c.descricao_cnae || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
          const fullText = `${nameText} ${descCnae}`;

          const hasDistIndicator = distributorIndicators.some(ind => nameText.includes(ind));
          const isWholesaleCnae = descCnae.includes('atacad') || descCnae.includes('distribui');
          const hasProductMatch = productKeywords.some(pk => fullText.includes(pk));

          if (!hasDistIndicator && !isWholesaleCnae) return false;
          return hasProductMatch;
        });
        console.log(`🏪 Distributor strict filter: ${allCompanies.length} (removed ${beforeDistFilter - allCompanies.length} off-type distributors)`);
      }



      // Política (100% baseada em NOME, sem CNAE):
      // Aceita o lead apenas se o nome (nome_fantasia/razao_social) contiver
      // termos relevantes ao segmento.
      allCompanies = allCompanies.filter(c => {
        if (isBarSegment(c._segment || '')) return matchesBarName(c);
        if (isRepresentativeSegment(c._segment || '')) return matchesRepresentativeName(c);
        // Agropecuária: já validada pelo scoring pipeline (CNAE + descrição + nome + negativos)
        if (c._agroScored) return true;
        // Seating requires its product AND manufacturing name, even for CNAE candidates.
        if (isSeatingIndustrySegment(c._segment || '')) return matchesSeatingIndustryName(c);
          if (isToiletPaperSegment(c._segment || '')) return matchesToiletPaperSegment(c);
        // Results found via official CNAE code always pass relevance filter
        if (c._viaCnae) return true;


        const seg = (c._segment || '').trim().toLowerCase();
        const termSets = segTermSetsMap.get(seg);
        const coreKeywords = segCoreKeywordsMap.get(seg);
        if (!termSets || termSets.length === 0) return true;

        const nameText = c._nameText || '';

        // At least one core keyword must appear in the business name
        if (coreKeywords && coreKeywords.length > 0) {
          const hasAnyCoreKeyword = coreKeywords.some(kw => nameText.includes(kw));
          if (!hasAnyCoreKeyword) return false;
        }

        // Split terms into multi-word (2+ significant words) and single-word
        const multiWordSets = termSets.filter(ws => ws.length >= 2);
        const singleWordSets = termSets.filter(ws => ws.length === 1);

        // If multi-word terms exist, PREFER them: require at least one multi-word match
        if (multiWordSets.length > 0) {
          const hasMultiWordMatch = multiWordSets.some(words => words.every(w => nameText.includes(w)));
          if (hasMultiWordMatch) return true;
          // If a core keyword is already in the name, accept via single-word match
          if (singleWordSets.length > 0) {
            const hasSingleWordMatch = singleWordSets.some(words => words.every(w => nameText.includes(w)));
            if (hasSingleWordMatch) return true;
          }
          return false;
        }

        // Only single-word terms: accept any match
        return singleWordSets.some(words => words.every(w => nameText.includes(w)));
      });
      console.log(`🎯 Universal relevance filter (name-only): ${allCompanies.length} (removed ${beforeUniversalFilter - allCompanies.length} irrelevant results)`);
    }

    // ===== PADARIAS: exclude leads with "mercado" in the name =====
    const hasPadariasSegment = segments.some((s: string) => {
      const n = normalizeText(s).toLowerCase();
      return n === 'padarias' || n === 'padaria';
    });
    if (hasPadariasSegment) {
      const beforePadFilter = allCompanies.length;
      allCompanies = allCompanies.filter(c => {
        return !/mercad/.test(c._nameText || '');
      });
      console.log(`🥖 Padarias name filter (excluding "mercado"): ${allCompanies.length} (removed ${beforePadFilter - allCompanies.length})`);
    }

    // ===== TRANSFORM TO LEAD FORMAT =====
    const segmentDisplayNames: { [key: string]: string } = {};
    segments.forEach((seg: string) => {
      const lower = seg.toLowerCase();
      let display = seg;
      if (lower.endsWith('rias')) display = seg.slice(0, -1);
      else if (lower.endsWith('as') && lower.length > 4) display = seg.slice(0, -1);
      segmentDisplayNames[lower] = display.charAt(0).toUpperCase() + display.slice(1);
    });

    let leads = allCompanies.map((c: any, index: number) => {
      const phone1 = (isSeatingIndustrySegment(c._segment || '') ? hasValidSeatingPhone(c.telefone_1) : isToiletPaperSegment(c._segment || '') ? hasValidToiletPaperPhone(c.telefone_1) : isPhoneValid(c.telefone_1)) ? c.telefone_1 : (c.telefone_2 || '');
      const phoneValidation = validatePhone(phone1);
      // Format name: use razao_social if nome_fantasia is weird, too short, or too generic
      const nfRaw = (c.nome_fantasia || '').trim();
      const nfWords = nfRaw.split(/\s+/).filter(Boolean);
      const isWeirdName = !nfRaw || /^\*+$/.test(nfRaw) || /^[^a-zA-Z0-9À-ÿ\s]{2,}/.test(nfRaw) || /[@#*]{2,}/.test(nfRaw) || !/[a-zA-ZÀ-ÿ]{2,}/.test(nfRaw);
      const isTooShort = nfRaw.length < 5 || (nfWords.length === 1 && nfRaw.length < 8);
      const hasRazaoSocial = c.razao_social && c.razao_social.trim().length > 3;
      let rawName = (isWeirdName || (isTooShort && hasRazaoSocial)) && c._verifiedDisplayName ? c._verifiedDisplayName : (isWeirdName || (isTooShort && hasRazaoSocial)) ? (c.razao_social || 'Empresa') : nfRaw;
      // Convert from ALL CAPS to Title Case
      const name = rawName.replace(/[^\s]+/g, (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
      const addressParts = [c.endereco, c.bairro, c.cidade, c.estado, c.cep].filter(Boolean);
      const address = addressParts.map((part: string) => part.replace(/[^\s]+/g, (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(', ');
      const category = segmentDisplayNames[c._segment?.toLowerCase()] || c._segment || segment;
      const { employeeCount, companySize, revenue } = estimateCompanySize(c);
      const matchScore = calculateMatchScore(c);
      const reasons = generateReasons(c, category, matchScore);
      const isMatriz = (c.matriz_filial || '').toUpperCase() === 'MATRIZ';

      return {
        id: `db-${c.id}-${index}`,
        name,
        address: address || 'Endereço não disponível',
        phone: phoneValidation.valid ? phoneValidation.normalized : phone1,
        phoneValid: phoneValidation.valid,
        email: c.email ? c.email.toLowerCase() : '',
        website: null,
        instagram: '',
        facebook: '',
        hasWhatsApp: phoneValidation.isWhatsApp,
        placeId: c.id,
        cnpj: c.cnpj || '',
        category,
        rating: 0,
        reviews: 0,
        matchScore,
        confidenceScore: matchScore,
        source: 'receita_federal',
        responsible: c.nome_socio || 'Gerente',
        employeeCount,
        companySize,
        revenue,
        openedDate: c.data_abertura || '',
        reasons,
        isMatriz,
        digitalPresence: 'unknown',
        digitalActivity: 'unknown',
        dataQuality: {
          hasValidPhone: phoneValidation.valid,
          hasSocialMedia: false,
          hasWhatsApp: phoneValidation.isWhatsApp,
          hasWebsite: false,
          fromGoogleMaps: false,
          fromReceitaFederal: true
        },
        needsReview: false,
        descricaoCnae: c.descricao_cnae || '',
        porte: c.porte || '',
        capitalSocial: c.capital_social || 0,
        nomeSocio: c.nome_socio || '',
        // Full Receita Federal raw fields (for advanced export)
        razaoSocial: c.razao_social || '',
        nomeFantasia: c.nome_fantasia || '',
        telefone1: c.telefone_1 || '',
        telefone2: c.telefone_2 || '',
        cnaePrincipal: c.cnae_principal || '',
        cnaeSecundaria: c.cnae_secundaria || '',
        naturezaJuridica: c.natureza_juridica || '',
        situacaoCadastral: c.situacao_cadastral || '',
        dataSituacaoCadastral: c.data_situacao_cadastral || '',
        motivoSituacao: c.motivo_situacao || '',
        matrizFilial: c.matriz_filial || '',
        mei: c.mei || '',
        simples: c.simples || '',
        endereco: c.endereco || '',
        complemento: c.complemento || '',
        bairro: c.bairro || '',
        cidade: c.cidade || '',
        estado: c.estado || '',
        cep: c.cep || '',
        faixaEtariaSocio: c.faixa_etaria_socio || '',
        qualificacaoSocio: c.qualificacao_socio || '',
      };
    });

    // ===== WHATSAPP FILTER =====
    if (filterWhatsappOnly && leads.length > 0) {
      const before = leads.length;
      leads = leads.filter((l: any) => l.hasWhatsApp);
      console.log(`📱 WhatsApp filter: ${leads.length} (removed ${before - leads.length})`);
    }

    // ===== SORT by match score =====
    leads.sort((a: any, b: any) => b.matchScore - a.matchScore);

    // ===== LIMIT =====
    if (leads.length > MAX_LEADS) {
      leads = leads.slice(0, MAX_LEADS);
    }

    console.log(`✅ FINAL: ${leads.length} leads (elapsed: ${Date.now() - FUNCTION_START}ms)`);

    // ===== GET USER ID FOR LOGGING (skip if near timeout) =====
    // Capture auth header EARLY (before request body might be closed by client disconnect)
    let cachedAuthHeader: string | null = null;
    let cachedUserEmail: string | null = null;
    try { cachedAuthHeader = req.headers.get('authorization'); } catch { /* request closed */ }

    let userId: string | null = null;
    if (!isNearTimeout() && cachedAuthHeader) {
      try {
        const supabaseAuth = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") || "", {
          global: { headers: { Authorization: cachedAuthHeader } }
        });
        const { data: { user } } = await supabaseAuth.auth.getUser();
        if (user) { userId = user.id; cachedUserEmail = user.email || ''; }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Silence "request closed" noise (user closed tab) - not a real error
        if (!msg.includes('request closed') && !msg.includes('connection closed')) {
          console.error("⚠️ Auth error:", msg);
        }
      }
    }

    // 🚫 CACHE DESABILITADO: não gravamos mais resultados em cache
    // Toda pesquisa será sempre executada ao vivo na próxima vez.

    // ===== LOG SEARCH =====
    // Atualiza o log inicial (ou cria um novo se o log inicial falhou)
    const effectiveUserId = userId || earlyUserId;
    const effectiveUserEmail = cachedUserEmail || earlyUserEmail || '';
    const finalSearchConfig = {
      segment,
      region: region.trim(),
      businessType: bizType,
      whatsappOnly: !!whatsappOnly,
      receitaFederalOnly: !!receitaFederalOnly,
      isTrial: !!isTrial,
      originalCity,
      correctedCity,
      status: 'completed',
    };
    const sampleResults = (leads as any[]).slice(0, 300).map((l: any) => ({
      name: l.name, address: l.address, phone: l.phone, category: l.category,
      website: l.website, instagram: l.instagram, email: l.email,
    }));

    if (effectiveUserId) {
      try {
        if (earlyLogId) {
          await adminClient.from("search_logs")
            .update({ search_config: finalSearchConfig, results_count: leads.length, results: sampleResults })
            .eq('id', earlyLogId);
        } else {
          await adminClient.from("search_logs").insert({
            user_id: effectiveUserId,
            user_email: effectiveUserEmail,
            search_type: 'leads',
            search_config: finalSearchConfig,
            results_count: leads.length,
            results: sampleResults,
          });
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (!msg.includes('request closed') && !msg.includes('connection closed')) {
          console.error("⚠️ Search log error:", msg);
        }
      }

      // ===== AUDITORIA POR LEAD: registra termos que casaram e flag de suspeito =====
      try {
        const normalize = (s: string) => (s || '')
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        const selectedSegments = Array.isArray(segments) && segments.length > 0 ? segments.map(String) : [String(segment || '')].filter(Boolean);
        const displayForSegment = (seg: string) => {
          const lower = seg.toLowerCase();
          let display = seg;
          if (lower.endsWith('rias')) display = seg.slice(0, -1);
          else if (lower.endsWith('as') && lower.length > 4) display = seg.slice(0, -1);
          return display.charAt(0).toUpperCase() + display.slice(1);
        };
        const displayToSegment = new Map<string, string>();
        for (const seg of selectedSegments) displayToSegment.set(normalize(displayForSegment(seg)), seg);

        if (selectedSegments.length > 0 && leads.length > 0) {
          const { categoryTerms } = await import("../_shared/category-terms.ts");
          const ct = categoryTerms as Record<string, string[]>;

          const termsCache = new Map<string, string[]>();
          const resolveSegmentForLead = (leadCategory: string) => {
            const categoryKey = normalize(leadCategory);
            return displayToSegment.get(categoryKey) || (selectedSegments.length === 1 ? selectedSegments[0] : selectedSegments[0]);
          };
          const effectiveTermsFor = (segLabel: string) => {
            const segKey = normalize(segLabel.split(',')[0]);
            if (termsCache.has(segKey)) return termsCache.get(segKey)!;
            const baseTerms: string[] = ct[segKey]
              || (Object.entries(ct).find(([k]) => k === segKey || k.includes(segKey) || segKey.includes(k))?.[1] ?? [segKey]);
            const ov = SEGMENT_OVERRIDES.get(segKey);
            const removed = new Set(((ov?.removed_terms as string[]) || []).map((t: string) => normalize(t)));
            const effective = Array.from(new Set([
              ...baseTerms.map(t => normalize(t)).filter(t => t && !removed.has(t)),
              ...((ov?.added_terms as string[]) || []).map(t => normalize(t)).filter(t => t && !removed.has(t)),
            ])).filter(Boolean);
            termsCache.set(segKey, effective);
            return effective;
          };

          const refreshedSegments = new Map<string, { label: string; termsCount: number }>();
          const auditRows = (leads as any[]).slice(0, 30).map((l: any) => {
            const auditSegmentLabel = resolveSegmentForLead(String(l.category || ''));
            const auditSegmentKey = normalize(auditSegmentLabel.split(',')[0]);
            const effectiveTerms = effectiveTermsFor(auditSegmentLabel);
            refreshedSegments.set(auditSegmentKey, { label: auditSegmentLabel, termsCount: effectiveTerms.length });

            // Confiabilidade do monitor: validar somente pelo NOME REAL da empresa.
            // Usa nome exibido + razão social + nome fantasia; NÃO usa a categoria gerada pelo app,
            // pois isso criava falso positivo/falso alerta em pesquisas multi-segmento.
            const companyNameText = normalize([l.name, l.razaoSocial, l.nomeFantasia].filter(Boolean).join(' '));
            const matched = effectiveTerms.filter(t => companyNameText.includes(t));
            const phraseMatches = matched.filter(t => t.includes(' ')).length;
            const score = matched.length === 0
              ? 0
              : Math.min(100, 70 + Math.min(matched.length, 4) * 5 + phraseMatches * 10);
            const isSuspicious = matched.length === 0;
            return {
              search_log_id: earlyLogId || null,
              user_id: effectiveUserId,
              segment_key: auditSegmentKey,
              segment_label: auditSegmentLabel,
              lead_name: String(l.name || '').slice(0, 300),
              lead_category: String(l.category || '').slice(0, 200),
              matched_terms: matched.slice(0, 10),
              relevance_score: score,
              is_suspicious: isSuspicious,
            };
          });
          if (auditRows.length > 0) {
            await adminClient.from("search_lead_audit").insert(auditRows);
          }

          // Automatic aggregation only when the existing snapshot is at least 24 hours old.
          // Manual recalculation remains immediate in compute-segment-stats.
          try {
            const { data: snapshots, error: snapshotError } = await adminClient
              .from("segment_stats")
              .select("segment_key,last_computed_at")
              .in("segment_key", Array.from(refreshedSegments.keys()));
            if (snapshotError) throw snapshotError;
            const updatedAt = new Map((snapshots || []).map((s: any) => [s.segment_key, Date.parse(s.last_computed_at)]));
            for (const [segKey, meta] of refreshedSegments.entries()) {
              const last = updatedAt.get(segKey);
              if (typeof last === "number" && Number.isFinite(last) && Date.now() - last < 24 * 60 * 60 * 1000) continue;
              await adminClient.rpc("refresh_segment_stats_from_audit", {
                p_segment_key: segKey,
                p_segment_label: meta.label,
                p_terms_count: meta.termsCount,
              });
            }
          } catch (e) {
            console.warn("refresh_segment_stats_from_audit failed:", e instanceof Error ? e.message : String(e));
          }
        }
      } catch (e) {
        console.warn("audit insert failed:", e instanceof Error ? e.message : String(e));
      }
    }


    // Sempre retorna 200 — array vazio quando não há leads (frontend trata 0 resultados)
    const responseBody = JSON.stringify({
      leads,
      originalCity,
      correctedCity,
      total: leads.length,
      message: leads.length === 0
        ? `Nenhum estabelecimento encontrado para "${segment}" em ${region}. Tente outra região ou outro segmento.`
        : undefined,
    });

    // 🗜️ GZIP para payloads grandes — evita truncamento em mobile/redes lentas.
    // Sem isso, respostas de 5-8MB podem falhar no transporte e o cliente recebe 0 leads
    // mesmo quando o servidor logou "completed" com centenas/milhares de resultados.
    const acceptEnc = (req.headers.get('accept-encoding') || '').toLowerCase();
    const shouldGzip = acceptEnc.includes('gzip') && responseBody.length > 100_000;
    if (shouldGzip) {
      try {
        const stream = new Blob([responseBody]).stream().pipeThrough(new CompressionStream('gzip'));
        return new Response(stream, {
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/json',
            'Content-Encoding': 'gzip',
            'Vary': 'Accept-Encoding',
            'X-Leads-Count': String(leads.length),
          },
        });
      } catch (gzErr) {
        console.warn('gzip failed, sending uncompressed:', gzErr instanceof Error ? gzErr.message : String(gzErr));
      }
    }

    return new Response(responseBody, {
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        'X-Leads-Count': String(leads.length),
      },
    });

  } catch (error) {
    const errMsg = error instanceof Error ? error.message : "Erro desconhecido";
    console.error("❌ Error:", error);

    // Marca o log inicial como erro para que a busca apareça no histórico
    if (earlyLogId && earlyAdminClient) {
      try {
        await earlyAdminClient.from("search_logs")
          .update({
            search_config: { ...(earlySearchConfig || {}), status: 'error', error: errMsg.slice(0, 500) },
            results_count: 0,
          })
          .eq('id', earlyLogId);
      } catch (_e) { /* swallow */ }
    } else if (earlyAdminClient && earlyUserId) {
      try {
        await earlyAdminClient.from("search_logs").insert({
          user_id: earlyUserId,
          user_email: earlyUserEmail || '',
          search_type: 'leads',
          search_config: { ...(earlySearchConfig || {}), status: 'error', error: errMsg.slice(0, 500) },
          results_count: 0,
          results: [],
        });
      } catch (_e) { /* swallow */ }
    }

    return new Response(JSON.stringify({ error: errMsg }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

});
