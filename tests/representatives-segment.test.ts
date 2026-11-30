import { describe, expect, test } from 'bun:test';
import { isRepresentativeSegment, matchesRepresentativeName, passesRepresentativeSegment, representativeSearchTerms } from '../supabase/functions/_shared/representatives-segment';

describe('Representatives in company searches', () => {
  test.each(['Representantes', 'Representantes Comerciais', 'Representações Comerciais'])('recognizes %s', segment => {
    expect(isRepresentativeSegment(segment)).toBe(true);
  });
  test.each(['Garcia Representações', 'Silva Representante Comercial', 'Comércio e Representações Sul', 'Agente Comercial Sul', 'Agentes Comerciais Sul', 'Agenciamento de Vendas Sul', 'Intermediação de Negócios Sul', 'Intermediários do Comércio Sul'])('qualifies %s by name', name => {
    expect(matchesRepresentativeName({ razao_social: name })).toBe(true);
  });
  test.each(['Loja de Roupas Sul', 'Assessoria Comercial Sul', 'Distribuidora de Alimentos Sul', 'Representação Artística Sul', 'Representação Judicial Sul', 'Sindicato dos Representantes Comerciais', 'Igreja Representantes da Fé', 'Representatividade Consultoria'])('rejects %s', name => {
    expect(matchesRepresentativeName({ nome_fantasia: name })).toBe(false);
  });
  test('does not qualify using classification or split unrelated names', () => {
    expect(matchesRepresentativeName({ nome_fantasia: 'Agente', razao_social: 'Comercial Silva' })).toBe(false);
    expect(matchesRepresentativeName({ nome_fantasia: 'Silva', razao_social: 'Silva Serviços' })).toBe(false);
  });
  test('keeps unrelated segments unchanged and qualifies partial candidates', () => {
    expect(passesRepresentativeSegment({ _segment: 'Restaurantes', nome_fantasia: 'Restaurante Silva' })).toBe(true);
    expect(passesRepresentativeSegment({ _segment: 'Representantes', nome_fantasia: 'Loja Silva' })).toBe(false);
  });
  test('retrieves major naming variants without standalone retail terms', () => {
    expect(representativeSearchTerms).toContain('representacoes');
    expect(representativeSearchTerms).toContain('agenciamento de vendas');
    expect(representativeSearchTerms).toContain('intermediacao comercial');
    expect(representativeSearchTerms).not.toContain('comercial');
  });
});