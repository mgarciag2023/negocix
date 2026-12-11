import { describe, expect, test } from 'bun:test';
import {
  hasToiletPaperProductName,
  isToiletPaperIndustrySegment,
  matchesToiletPaperIndustry,
  matchesToiletPaperIndustryName,
  passesToiletPaperIndustry,
  toiletPaperIndustryTerms,
} from './toilet-paper-industry';

describe('Indústrias de Papel Higiênico', () => {
  test('recognizes only the dedicated segment label', () => {
    expect(isToiletPaperIndustrySegment('Indústrias de Papel Higiênico')).toBe(true);
    expect(isToiletPaperIndustrySegment('industrias de papel higienico')).toBe(true);
    expect(isToiletPaperIndustrySegment('Indústrias de Papel Higiênico e Descartáveis')).toBe(false);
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
      cnae_principal: '1742799',
    })).toBe(true);
    expect(matchesToiletPaperIndustry({ razao_social: 'PAPEL HIGIENICO CENTRAL LTDA', cnae_principal: '3101200' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'LIDER PAPEIS LTDA', cnae_principal: '1742799' })).toBe(false);
  });

  test('rejects sellers, distributors and representatives without production evidence', () => {
    expect(matchesToiletPaperIndustry({ razao_social: 'LOJA DE PAPEL HIGIENICO LTDA' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'DISTRIBUIDORA DE PAPEL HIGIENICO LTDA', cnae_principal: '4649408' })).toBe(false);
    expect(matchesToiletPaperIndustry({ razao_social: 'REPRESENTACAO DE PAPEL HIGIENICO LTDA' })).toBe(false);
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
    expect(toiletPaperIndustryTerms).not.toContain('papel');
    expect(toiletPaperIndustryTerms).not.toContain('higiene');
    expect(toiletPaperIndustryTerms).not.toContain('tissue');
    expect(toiletPaperIndustryTerms).not.toContain('descartaveis');
  });

  test('product detection requires both paper and hygienic words', () => {
    expect(hasToiletPaperProductName({ razao_social: 'PAPEL HIGIENICO PADRAO' })).toBe(true);
    expect(hasToiletPaperProductName({ razao_social: 'HIGIENE E PAPEL LTDA' })).toBe(false);
  });
});
