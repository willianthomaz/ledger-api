import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LedgerError, LedgerStore } from '../src/server/ledgerStore.ts';
import { formatCents, parseDecimalToCents } from '../src/lib/money.ts';

describe('NorthBridge Ledger Service — Regras Contábeis e Padrões 2026', () => {
  it('converte e formata valores monetários sem aritmética de ponto flutuante', () => {
    assert.equal(parseDecimalToCents('1.250,50'), 125050);
    assert.equal(parseDecimalToCents('1250.50'), 125050);
    assert.equal(parseDecimalToCents('0,01'), 1);
    assert.equal(parseDecimalToCents('R$ 19,99'), 1999);
    assert.equal(parseDecimalToCents('-10,00'), null);
    assert.equal(parseDecimalToCents('0,00'), null);
    assert.equal(formatCents(125050, 'BRL'), 'R$ 1.250,50');
    assert.equal(formatCents(9500000, 'USD'), 'US$ 95.000,00');
  });

  it('cadastra contas, rejeita duplicidade e exige saldo zero para encerramento', () => {
    const store = new LedgerStore({ seed: false });
    const acc = store.createAccount({
      holderName: 'Empresa Teste',
      externalReference: 'NB-TESTE-01',
      type: 'OPERATING',
      currency: 'BRL',
    });

    assert.equal(acc.balanceCents, 0);
    assert.equal(acc.status, 'ACTIVE');

    assert.throws(
      () =>
        store.createAccount({
          holderName: 'Outra Empresa',
          externalReference: 'NB-TESTE-01',
          type: 'OPERATING',
          currency: 'BRL',
        }),
      (err: unknown) => err instanceof LedgerError && err.status === 409 && err.code === 'DUPLICATE_EXTERNAL_REFERENCE'
    );

    store.postTransaction(
      {
        accountId: acc.id,
        type: 'CREDIT',
        amountCents: 10000,
        description: 'Depósito inicial',
      },
      'idem-close-test-1'
    );

    assert.throws(
      () => store.updateAccountStatus(acc.id, 'CLOSED'),
      (err: unknown) => err instanceof LedgerError && err.status === 422 && err.code === 'ACCOUNT_NON_ZERO_BALANCE'
    );
  });

  it('garante idempotência SHA-256 (replay 200 e conflito 409) e bloqueia ponto flutuante', () => {
    const store = new LedgerStore({ seed: false });
    const acc = store.createAccount({
      holderName: 'Conta Idempotência',
      externalReference: 'NB-IDEM-01',
      type: 'SETTLEMENT',
      currency: 'BRL',
    });

    assert.throws(
      () =>
        store.postTransaction(
          {
            accountId: acc.id,
            type: 'CREDIT',
            amountCents: 12.34,
            description: 'Tentativa com float',
          },
          'idem-float'
        ),
      (err: unknown) => err instanceof LedgerError && err.status === 400
    );

    const first = store.postTransaction(
      {
        accountId: acc.id,
        type: 'CREDIT',
        amountCents: 50000,
        description: 'Recebimento Pix',
        reference: 'PIX-01',
      },
      'idem-key-unique'
    );
    assert.equal(first.replayed, false);
    assert.equal(first.accountBalanceCents, 50000);

    const replay = store.postTransaction(
      {
        accountId: acc.id,
        type: 'CREDIT',
        amountCents: 50000,
        description: 'Recebimento Pix',
        reference: 'PIX-01',
      },
      'idem-key-unique'
    );
    assert.equal(replay.replayed, true);
    assert.equal(replay.transaction.id, first.transaction.id);
    assert.equal(store.getAccountBalance(acc.id).balanceCents, 50000);

    assert.throws(
      () =>
        store.postTransaction(
          {
            accountId: acc.id,
            type: 'CREDIT',
            amountCents: 99900,
            description: 'Payload alterado',
            reference: 'PIX-01',
          },
          'idem-key-unique'
        ),
      (err: unknown) => err instanceof LedgerError && err.status === 409 && err.code === 'IDEMPOTENCY_KEY_CONFLICT'
    );
  });

  it('executa transferências atômicas por partidas dobradas e isola moedas', () => {
    const store = new LedgerStore({ seed: false });
    const origemBrl = store.createAccount({
      holderName: 'Origem BRL',
      externalReference: 'NB-ORIG-BRL',
      type: 'OPERATING',
      currency: 'BRL',
    });
    const destinoBrl = store.createAccount({
      holderName: 'Destino BRL',
      externalReference: 'NB-DEST-BRL',
      type: 'SETTLEMENT',
      currency: 'BRL',
    });
    const contaUsd = store.createAccount({
      holderName: 'Conta USD',
      externalReference: 'NB-CONTA-USD',
      type: 'SETTLEMENT',
      currency: 'USD',
    });

    store.postTransaction(
      {
        accountId: origemBrl.id,
        type: 'CREDIT',
        amountCents: 100000,
        description: 'Saldo inicial',
      },
      'idem-trf-fund'
    );

    // Bloqueia moedas diferentes
    assert.throws(
      () =>
        store.postTransfer(
          {
            sourceAccountId: origemBrl.id,
            destinationAccountId: contaUsd.id,
            amountCents: 1000,
            description: 'Tentativa cross-currency',
          },
          'idem-trf-fx'
        ),
      (err: unknown) => err instanceof LedgerError && err.status === 422 && err.code === 'CURRENCY_MISMATCH'
    );

    const trf = store.postTransfer(
      {
        sourceAccountId: origemBrl.id,
        destinationAccountId: destinoBrl.id,
        amountCents: 35000,
        description: 'Repasse interno',
      },
      'idem-trf-001'
    );

    assert.equal(trf.replayed, false);
    assert.equal(trf.debitTransaction.journalId, trf.journalId);
    assert.equal(trf.creditTransaction.journalId, trf.journalId);
    assert.equal(trf.sourceBalanceCents, 65000);
    assert.equal(trf.destinationBalanceCents, 35000);

    const integrity = store.verifyIntegrity();
    assert.equal(integrity.valid, true);
    assert.equal(integrity.checkedEntries, 3);
  });

  it('realiza estorno imutável compensatório e impede estorno duplicado', () => {
    const store = new LedgerStore({ seed: false });
    const acc = store.createAccount({
      holderName: 'Conta Estorno',
      externalReference: 'NB-REV-01',
      type: 'OPERATING',
      currency: 'BRL',
    });

    const credit = store.postTransaction(
      {
        accountId: acc.id,
        type: 'CREDIT',
        amountCents: 25000,
        description: 'Venda cartão',
      },
      'idem-rev-credit'
    );

    const reversed = store.reverseTransaction(
      credit.transaction.id,
      'Chargeback confirmado',
      'idem-rev-op-1'
    );

    assert.equal(reversed.replayed, false);
    assert.equal(reversed.reversalTransaction.type, 'DEBIT');
    assert.equal(reversed.reversalTransaction.amountCents, 25000);
    assert.equal(reversed.accountBalanceCents, 0);

    assert.throws(
      () => store.reverseTransaction(credit.transaction.id, 'Segundo estorno', 'idem-rev-op-2'),
      (err: unknown) => err instanceof LedgerError && err.status === 409 && err.code === 'ALREADY_REVERSED'
    );

    const integrity = store.verifyIntegrity();
    assert.equal(integrity.valid, true);
    assert.equal(integrity.discrepancies.length, 0);
  });
});
