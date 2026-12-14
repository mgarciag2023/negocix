import { describe, expect, test } from 'bun:test';
import {
  hasToiletPaperProductName,
  isToiletPaperIndustrySegment,
  isToiletPaperSupplierSegment,
  matchesToiletPaperSegment,
  matchesToiletPaperIndustry,
  matchesToiletPaperBusiness,
  matchesToiletPaperSupplierName,
  matchesToiletPaperIndustryName,
  passesToiletPaperIndustry,
  toiletPaperIndustryTerms,
  toiletPaperSupplierTerms,
  getToiletPaperVerification,
  hasValidToiletPaperPhone,
  verifiedToiletPaperManufacturers,
  verifiedToiletPaperSuppliers,
  verifiedToiletPaperCnpjs,
} from './toilet-paper-industry';

describe('Indústrias de Papel Higiênico', () => {
  test('recognizes only the dedicated segment label', () => {
    expect(isToiletPaperIndustrySegment('Indústrias de Papel Higiênico')).toBe(true);
    expect(isToiletPaperIndustrySegment('industrias de papel higienico')).toBe(true);
    expect(isToiletPaperIndustrySegment('Indústrias de Papel Higiênico e Descartáveis')).toBe(false);
    expect(isToiletPaperSupplierSegment('Fornecedores e Distribuidores de Papel Higiênico')).toBe(true);
    expect(isToiletPaperSupplierSegment('Indústrias de Papel Higiênico')).toBe(false);
  });

  test('never admits suppliers or distributors in the manufacturers category', () => {
    const distributor = { _segment: 'Indústrias de Papel Higiênico', razao_social: '58.993.543 ANDRE JARDEL DE PAULA', cnpj: '58.993.543/0001-37', telefone_1: '(51) 99999-9999' };
    expect(matchesToiletPaperSegment(distributor)).toBe(false);
    expect(passesToiletPaperIndustry(distributor)).toBe(false);
    expect(matchesToiletPaperSegment({ ...distributor, _segment: 'Fornecedores e Distribuidores de Papel Higiênico' })).toBe(true);
    expect(matchesToiletPaperSegment({ ...distributor, _toiletPaperReviewedAs: 'supplier' as const })).toBe(false);
    expect(matchesToiletPaperSegment({ ...distributor, _segment: 'Fornecedores e Distribuidores de Papel Higiênico', _toiletPaperReviewedAs: 'supplier' as const })).toBe(true);
  });

  test('accepts explicit toilet-paper manufacturers', () => {
    expect(matchesToiletPaperIndustryName({ razao_social: 'INDUSTRIA DE PAPEL HIGIENICO LTDA' })).toBe(true);
    expect(matchesToiletPaperIndustryName({ razao_social: 'FÁBRICA DE PAPÉIS HIGIÊNICOS LTDA' })).toBe(true);
    expect(matchesToiletPaperIndustryName({ razao_social: 'FABRICANTE DE PAPEL HIGIÊNICO LTDA' })).toBe(true);
  });

  test('accepts tissue conversion only when toilet paper is explicit', () => {
    expect(matchesToiletPaperIndustryName({ razao_social: 'CONVERSORA DE PAPEL HIGIENICO LTDA' })).toBe(true);
    expect(matchesToiletPaperIndustryName({ razao_social: 'BENEFICIAMENTO DE PAPEL HIGIENICO LTDA' })).toBe(true);
    expect(matchesToiletPaperIndustryName({ razao_social: 'CONVERSORA DE TISSUE LTDA' })).toBe(false);
  });

  test('allows product and manufacturing evidence across the two registered names', () => {
    expect(matchesToiletPaperIndustryName({
      nome_fantasia: 'POP LEVE PAPEIS HIGIENICOS',
      razao_social: 'R.P.Z. INDUSTRIA E COMERCIO DE PAPEL LTDA',
    })).toBe(true);
  });

  test('uses specific manufacturing CNAE only with the exact product in the name', () => {
    expect(matchesToiletPaperIndustry({
      razao_social: 'LIDER PAPEL HIGIENICO LTDA',
      cnpj: '17.013.735/0001-52',
      cnae_principal: '1742799',
    })).toBe(true);
    expect(matchesToiletPaperIndustry({ razao_social: 'PAPEL HIGIENICO CENTRAL LTDA', cnae_principal: '3101200' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'LIDER PAPEIS LTDA', cnae_principal: '1742799' })).toBe(false);
  });

  test('keeps manufacturers distinct from suppliers and representatives', () => {
    expect(matchesToiletPaperIndustry({ razao_social: 'LOJA DE PAPEL HIGIENICO LTDA' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'DISTRIBUIDORA DE PAPEL HIGIENICO LTDA', cnae_principal: '4649408' })).toBe(false);
    expect(matchesToiletPaperBusiness({ razao_social: 'REPRESENTACAO DE PAPEL HIGIENICO LTDA' })).toBe(false);
  });

  test('accepts exact-product suppliers, distributors and wholesalers without requiring factory CNAE', () => {
    expect(matchesToiletPaperSupplierName({ razao_social: 'DISTRIBUIDORA DE PAPEL HIGIENICO LTDA' })).toBe(true);
    expect(matchesToiletPaperBusiness({ razao_social: 'FORNECEDOR DE PAPÉIS HIGIÊNICOS LTDA', cnae_principal: '4649408' })).toBe(true);
    expect(matchesToiletPaperBusiness({ razao_social: 'PAPEL HIGIENICO ATACADO LTDA' })).toBe(true);
    expect(matchesToiletPaperBusiness({ razao_social: 'LOJA DE PAPEL HIGIENICO LTDA' })).toBe(false);
    expect(matchesToiletPaperBusiness({ razao_social: 'DISTRIBUIDORA DE PAPEL TOALHA LTDA' })).toBe(false);
  });

  test('accepts a reviewed distributor whose legal name omits the product', () => {
    const company = { razao_social: '58.993.543 ANDRE JARDEL DE PAULA', cnpj: '58.993.543/0001-37' };
    expect(getToiletPaperVerification(company)?.company).toBe('Personall Distribuidora');
    expect(matchesToiletPaperBusiness(company)).toBe(true);
    expect(matchesToiletPaperIndustry(company)).toBe(false);
  });

  test('rejects generic paper, hygiene and disposable businesses', () => {
    expect(matchesToiletPaperIndustry({ razao_social: 'INDUSTRIA DE PAPEL TOALHA LTDA' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'FABRICA DE DESCARTAVEIS LTDA' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'INDUSTRIA DE HIGIENE PESSOAL LTDA' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'PAPELARIA E HIGIENE CENTRAL LTDA' })).toBe(false);
  });

  test('rejects unions and associations even when their names mention the industry', () => {
    expect(matchesToiletPaperIndustry({ razao_social: 'SINDICATO DOS TRABALHADORES NA INDUSTRIA DE PAPEL HIGIENICO' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'ASSOCIACAO DA INDUSTRIA DE PAPEL HIGIENICO' })).toBe(false);
  });

  test('does not change other segments in multi-segment searches', () => {
    expect(passesToiletPaperIndustry({ _segment: 'Pizzarias', razao_social: 'PIZZARIA CENTRAL' })).toBe(true);
    expect(passesToiletPaperIndustry({ _segment: 'Indústrias de Papel Higiênico', razao_social: 'LOJA DE PAPEL HIGIENICO' })).toBe(false);
  });

  test('retrieves exact product variants without generic standalone terms', () => {
    expect(toiletPaperIndustryTerms).toContain('papel higienico');
    expect(toiletPaperIndustryTerms).toContain('papéis higiênicos');
    expect(toiletPaperIndustryTerms).toContain('conversora de papel higienico');
    expect(toiletPaperIndustryTerms).not.toContain('fornecedor de papel higienico');
    expect(toiletPaperIndustryTerms).not.toContain('distribuidora de papel higienico');
    expect(toiletPaperSupplierTerms).toContain('fornecedor de papel higienico');
    expect(toiletPaperSupplierTerms).toContain('distribuidora de papel higienico');
    expect(toiletPaperSupplierTerms).toContain('papel higienico atacado');
    expect(toiletPaperIndustryTerms).not.toContain('papel');
    expect(toiletPaperIndustryTerms).not.toContain('higiene');
    expect(toiletPaperIndustryTerms).not.toContain('tissue');
    expect(toiletPaperIndustryTerms).not.toContain('descartaveis');
  });

  test('product detection requires both paper and hygienic words', () => {
    expect(hasToiletPaperProductName({ razao_social: 'PAPEL HIGIENICO PADRAO' })).toBe(true);
    expect(hasToiletPaperProductName({ razao_social: 'HIGIENE E PAPEL LTDA' })).toBe(false);
  });

  test('accepts reviewed brand factories even when the legal name omits toilet paper', () => {
    const mili = { razao_social: 'MILI S/A', cnpj: '78.908.266/0001-24', cnae_principal: '1742701' };
    expect(getToiletPaperVerification(mili)?.company).toBe('Mili — Curitiba');
    expect(matchesToiletPaperIndustry(mili)).toBe(true);
    expect(matchesToiletPaperIndustry({ ...mili, cnpj: '00.000.000/0001-00' })).toBe(false);
  });

  test('requires manufacturing CNAE for unreviewed companies with explicit names', () => {
    expect(matchesToiletPaperIndustry({ razao_social: 'INDUSTRIA DE PAPEL HIGIENICO LTDA', cnae_principal: '1742799' })).toBe(true);
    expect(matchesToiletPaperIndustry({ razao_social: 'INDUSTRIA DE PAPEL HIGIENICO LTDA', cnae_principal: '4649408' })).toBe(false);
  });

  test('rejects incomplete phone numbers even for reviewed manufacturers', () => {
    expect(hasValidToiletPaperPhone('(0051)0488-1466')).toBe(false);
    expect(hasValidToiletPaperPhone('(51)4848-700')).toBe(false);
    expect(hasValidToiletPaperPhone('(51)3484-8742')).toBe(true);
    const company = { _segment: 'Indústrias de Papel Higiênico', razao_social: 'ASTORIA PAPEIS LTDA', cnpj: '90.792.797/0001-08', telefone_1: '(0051)0488-1466' };
    expect(passesToiletPaperIndustry(company)).toBe(false);
    expect(passesToiletPaperIndustry({ ...company, telefone_2: '(51)3484-8742' })).toBe(true);
  });

  test('keeps 66 unique reviewed CNPJs across all three southern states with evidence links', () => {
    expect(verifiedToiletPaperManufacturers).toHaveLength(46);
    expect(verifiedToiletPaperSuppliers).toHaveLength(20);
    expect(verifiedToiletPaperCnpjs).toHaveLength(66);
    expect(new Set(verifiedToiletPaperCnpjs).size).toBe(66);
    expect(new Set([...verifiedToiletPaperManufacturers, ...verifiedToiletPaperSuppliers].map(item => item.state))).toEqual(new Set(['PR', 'SC', 'RS']));
    for (const item of [...verifiedToiletPaperManufacturers, ...verifiedToiletPaperSuppliers]) {
      expect(item.cnpj).toMatch(/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/);
      expect(item.evidence.length).toBeGreaterThan(20);
      expect(item.source.startsWith('https://')).toBe(true);
    }
  });
});
