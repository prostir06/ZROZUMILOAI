// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ChatEmptyState, {
  DEFAULT_EMPTY_HINT,
  FAQ_EMPTY_HINT,
  MAX_FAQ_CHIPS,
  resolveWorkspaceWelcome,
} from './ChatEmptyState';

describe('resolveWorkspaceWelcome', () => {
  it('returns plain hint when workspace is null', () => {
    expect(resolveWorkspaceWelcome(null)).toEqual({
      isWorkspace: false,
      greeting: DEFAULT_EMPTY_HINT,
      faqQuestions: [],
    });
  });

  it('builds default greeting when embed_greeting is empty', () => {
    expect(resolveWorkspaceWelcome({ id: 1, name: 'Алгебра' })).toEqual({
      isWorkspace: true,
      greeting: 'Вітаю! Я Помічник workspace «Алгебра».',
      faqQuestions: [],
    });
  });

  it('trims custom greeting, deduplicates FAQ strings, and enforces max limit', () => {
    const rawFaq = [
      '  Перше питання  ',
      '',
      null,
      42,
      'Перше питання',
      'Друге',
      'Третє',
      'Четверте',
      'Пʼяте',
      'Шосте',
      'Сьоме',
      'Восьме',
      'Девʼяте поза лімітом',
    ];
    const resolved = resolveWorkspaceWelcome({
      id: 2,
      name: 'Фізика',
      embed_greeting: '  Вітаю на курсі!  ',
      embed_faq_questions: rawFaq,
    });

    expect(resolved.isWorkspace).toBe(true);
    expect(resolved.greeting).toBe('Вітаю на курсі!');
    expect(resolved.faqQuestions).toHaveLength(MAX_FAQ_CHIPS);
    expect(resolved.faqQuestions[0]).toBe('Перше питання');
    expect(resolved.faqQuestions).not.toContain('Девʼяте поза лімітом');
  });
});

describe('ChatEmptyState component', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders plain prompt when workspace is missing', () => {
    render(<ChatEmptyState workspace={null} />);
    expect(screen.getByText(DEFAULT_EMPTY_HINT)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Швидкі питання' })).not.toBeInTheDocument();
  });

  it('renders default workspace greeting without FAQ group when list is empty', () => {
    render(<ChatEmptyState workspace={{ id: 1, name: 'Біологія', embed_faq_questions: [] }} />);
    expect(screen.getByText('Вітаю! Я Помічник workspace «Біологія».')).toBeInTheDocument();
    expect(screen.getByText(DEFAULT_EMPTY_HINT)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Швидкі питання' })).not.toBeInTheDocument();
  });

  it('renders custom greeting and FAQ chips and triggers callback on click', () => {
    const onSelectFaq = vi.fn();
    render(
      <ChatEmptyState
        workspace={{
          id: 3,
          name: 'Історія',
          embed_greeting: 'Питайте про лекції!',
          embed_faq_questions: ['Коли іспит?', 'Які теми на залік?'],
        }}
        onSelectFaq={onSelectFaq}
      />,
    );

    expect(screen.getByText('Питайте про лекції!')).toBeInTheDocument();
    expect(screen.getByText(FAQ_EMPTY_HINT)).toBeInTheDocument();

    const group = screen.getByRole('group', { name: 'Швидкі питання' });
    expect(group).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Коли іспит?' }));
    expect(onSelectFaq).toHaveBeenCalledTimes(1);
    expect(onSelectFaq).toHaveBeenCalledWith('Коли іспит?');
  });

  it('disables FAQ chips when disabled prop is true', () => {
    const onSelectFaq = vi.fn();
    render(
      <ChatEmptyState
        workspace={{
          id: 3,
          name: 'Історія',
          embed_faq_questions: ['Коли іспит?'],
        }}
        disabled
        onSelectFaq={onSelectFaq}
      />,
    );

    const chip = screen.getByRole('button', { name: 'Коли іспит?' });
    expect(chip).toBeDisabled();
    fireEvent.click(chip);
    expect(onSelectFaq).not.toHaveBeenCalled();
  });
});
