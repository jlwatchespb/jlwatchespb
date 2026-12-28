// src/lib/voice/assistant-view.ts
// Tradução pura do contrato AssistantResponse para o que a tela mostra. O front decide só por `status`
// e nunca exibe termos técnicos (STT, LLM, RPC...).

import type { AssistantAction, AssistantResponse } from '@/lib/api/assistant-response';

export type VoicePhase = 'idle' | 'recording' | 'uploading' | 'transcribing' | 'understanding' | 'executing' | 'done' | 'error';

export const PHASE_LABEL: Record<VoicePhase, string> = {
  idle: 'Toque e fale',
  recording: 'Ouvindo...',
  uploading: 'Enviando...',
  transcribing: 'Entendendo...',
  understanding: 'Entendendo...',
  executing: 'Registrando...',
  done: 'Pronto',
  error: 'Não deu certo',
};

export function isBusyPhase(phase: VoicePhase): boolean {
  return phase === 'uploading' || phase === 'transcribing' || phase === 'understanding' || phase === 'executing';
}

export type AssistantChoice = AssistantAction;

export function dispatchAssistantAction(
  choice: AssistantChoice,
  handlers: { submitAnswer: (value: string) => void; voiceReply: (prompt: string) => void }
): void {
  if (choice.action === 'submit_answer') handlers.submitAnswer(choice.value);
  else handlers.voiceReply(choice.prompt);
}

export interface AssistantView {
  tone: 'success' | 'info' | 'question' | 'error';
  title: string;
  message: string;
  undoOperationId?: string;
  choices: AssistantChoice[];
  interactionType?: 'binary' | 'choice' | 'freeform';
  retry: boolean;
  /** Espera resposta do usuário (pergunta pendente). */
  awaitingAnswer: boolean;
  /** A tela deve recarregar os dados (algo foi gravado). */
  refresh: boolean;
}

const stripPronto = (message: string) => message.replace(/^Pronto[.!]\s*/i, '').trim() || message;

export function assistantView(res: AssistantResponse | null | undefined): AssistantView {
  if (!res || typeof res !== 'object' || !('status' in res)) {
    return {
      tone: 'error',
      title: 'Não deu certo',
      message: 'Não consegui falar com o assistente. Tenta de novo.',
      choices: [],
      retry: true,
      awaitingAnswer: false,
      refresh: false,
    };
  }

  switch (res.status) {
    case 'executed':
      return {
        tone: 'success',
        title: 'Pronto',
        message: stripPronto(res.message),
        undoOperationId: res.undoAvailable && res.operationId ? res.operationId : undefined,
        choices: [],
        retry: false,
        awaitingAnswer: false,
        refresh: true,
      };
    case 'answered':
      return { tone: 'info', title: 'Resposta', message: res.message, choices: [], retry: false, awaitingAnswer: false, refresh: false };
    case 'needs_input': {
      const confirmation = res.field === 'confirmation';
      const choices: AssistantChoice[] = res.interaction?.type === 'binary' || res.interaction?.type === 'choice'
        ? [...res.interaction.actions] : [];
      return {
        tone: 'question',
        title: confirmation ? 'Confere?' : 'Preciso saber',
        message: res.message,
        choices,
        interactionType: res.interaction?.type,
        retry: false,
        awaitingAnswer: true,
        refresh: false,
      };
    }
    case 'error':
      return {
        tone: 'error',
        title: 'Não deu certo',
        message: res.message,
        choices: [],
        retry: res.retryable,
        awaitingAnswer: false,
        refresh: false,
      };
    default:
      return assistantView(null);
  }
}
