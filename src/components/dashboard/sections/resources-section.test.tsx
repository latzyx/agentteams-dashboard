import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResourcesSection } from './resources-section';
import { useAgentTeamsStore } from '@/lib/agentteams-store';

vi.mock('./team-agents/team-agents-section', () => ({
  AgentsSection: () => <div>agents-view</div>,
  TeamsSection: () => <div>teams-view</div>,
}));
vi.mock('./humans-section', () => ({ HumansSection: () => <div>humans-view</div> }));
vi.mock('./enterprise/organization', () => ({ default: () => <div>organization-view</div> }));

function setHash(hash: string) {
  Object.defineProperty(window, 'location', {
    writable: true,
    value: { ...window.location, hash },
  });
}

describe('ResourcesSection merged member & organization tabs', () => {
  beforeEach(() => {
    useAgentTeamsStore.setState({ userLevel: 3, enterpriseEnabled: true });
    setHash('#console/resources/workers');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens the tab named by a legacy resource deep link', async () => {
    setHash('#console/resources/humans');
    render(<ResourcesSection />);
    expect(await screen.findByText('humans-view')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '用户', selected: true })).toBeInTheDocument();
  });

  it('opens the organization tab for organization deep links', async () => {
    setHash('#console/resources/organization');
    render(<ResourcesSection />);
    expect(await screen.findByText('organization-view')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '组织架构', selected: true })).toBeInTheDocument();
  });

  it('switches tabs by writing the layered hash and follows back/forward', async () => {
    render(<ResourcesSection />);
    expect(await screen.findByText('agents-view')).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('tab', { name: '团队' }), { button: 0 });
    expect(window.location.hash).toBe('#console/resources/teams');
    expect(await screen.findByText('teams-view')).toBeInTheDocument();
    act(() => {
      setHash('#console/resources/workers');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByText('agents-view')).toBeInTheDocument();
  });

  it('keeps user, organization and Manager administration hidden from a Team account', async () => {
    useAgentTeamsStore.setState({ userLevel: 2 });
    setHash('#console/resources/humans');
    render(<ResourcesSection />);
    expect(screen.queryByRole('tab', { name: '用户' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '组织架构' })).toBeNull();
    expect(await screen.findByText('agents-view')).toBeInTheDocument();
    expect(screen.queryByText('humans-view')).toBeNull();
  });

  it('hides the organization tab when enterprise capabilities are off', async () => {
    useAgentTeamsStore.setState({ enterpriseEnabled: false });
    setHash('#console/resources/organization');
    render(<ResourcesSection />);
    expect(screen.queryByRole('tab', { name: '组织架构' })).toBeNull();
    expect(await screen.findByText('agents-view')).toBeInTheDocument();
    expect(screen.queryByText('organization-view')).toBeNull();
  });
});
