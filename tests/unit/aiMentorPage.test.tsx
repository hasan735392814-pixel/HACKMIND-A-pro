// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InferenceMode, InferenceSource } from 'firebase/ai';
import { LanguageProvider, useLanguage } from '../../src/contexts/LanguageContext';
import {
  MENTOR_IDEATION_SCHEMA,
  MENTOR_PITCH_SCHEMA,
  MENTOR_ROADMAP_SCHEMA
} from '../../src/services/hybridAI/promptRegistry';
import type { Project, UserProfile } from '../../src/types/domain';

const mockAuthState = vi.hoisted(() => ({
  user: {
    uid: 'participant_1',
    displayName: 'Participant Tester',
    email: 'participant@hackmind.ai',
    emailVerified: true
  },
  profile: {
    uid: 'participant_1',
    displayName: 'Participant Tester',
    approvedRole: 'participant' as const
  } as UserProfile,
  privateInfo: { aiCloudConsent: true },
  isAdmin: false,
  emailVerified: true,
  updateCloudConsent: vi.fn()
}));

const mockFirestore = vi.hoisted(() => ({
  listUserProjects: vi.fn(),
  saveProject: vi.fn()
}));

const mockInference = vi.hoisted(() => ({
  executeHybridInference: vi.fn()
}));

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState
}));

vi.mock('../../src/services/firebase/firestoreService', () => mockFirestore);

vi.mock('../../src/services/hybridAI/inferenceManager', async () => {
  const actual = await vi.importActual<typeof import('../../src/services/hybridAI/inferenceManager')>(
    '../../src/services/hybridAI/inferenceManager'
  );
  return {
    ...actual,
    executeHybridInference: mockInference.executeHybridInference
  };
});

import { AIMentorPage } from '../../src/pages/AIMentorPage';

const sampleProject: Project = {
  id: 'proj_1',
  hackathonId: 'hack_1',
  organizerId: 'org_1',
  teamId: 'team_1',
  ownerId: 'participant_1',
  memberIds: ['participant_1'],
  title: 'Original Solar App',
  problemStatement: '',
  proposedSolution: '',
  targetUsers: '',
  technologies: ['Vite'],
  roadmap: ['Existing Step A'],
  tasks: [
    {
      id: 'tsk_existing',
      title: 'Setup Repo (Lead)',
      assigneeName: 'Lead',
      status: 'todo',
      dueDate: ''
    }
  ],
  notes: '',
  aiMentorApprovedSummary: 'Initial notes',
  status: 'building'
};

function makeSuccessResult(taskKey: string, data: unknown) {
  return {
    ok: true,
    data,
    rawText: JSON.stringify(data),
    statusIndicator: 'CLOUD' as const,
    sdkInferenceSource: InferenceSource.IN_CLOUD,
    requestedMode:
      taskKey === 'mentor_roadmap'
        ? InferenceMode.PREFER_IN_CLOUD
        : InferenceMode.PREFER_ON_DEVICE,
    modelIdentifier: 'gemini-3.5-flash-lite',
    executedAt: '2026-12-20T12:00:00Z',
    durationMs: 250,
    fallbackOccurred: false
  };
}

function renderMentor() {
  return render(
    <MemoryRouter>
      <LanguageProvider>
        <AIMentorPage />
      </LanguageProvider>
    </MemoryRouter>
  );
}

describe('AIMentorPage Workflows, Preview Parity, Warnings & Save Safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockAuthState.emailVerified = true;
    mockAuthState.privateInfo = { aiCloudConsent: true };
    mockFirestore.listUserProjects.mockResolvedValue([sampleProject]);
    mockFirestore.saveProject.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it('passes workflow-specific responseSchema and renders all persisted ideation fields', async () => {
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        title: 'SolarMesh Pro',
        targetUsers: 'Rural clinic managers',
        problemStatement: 'Frequent power outages disrupt cold storage.',
        proposedSolution: 'Predictive solar battery balancing.',
        coreTechnologies: ['React', 'Firebase'],
        feasibilityNotes: 'Deployable MVP in 36 hours.'
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    await waitFor(() => {
      expect(mockInference.executeHybridInference).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'mentor_ideation',
          preferredMode: InferenceMode.PREFER_ON_DEVICE,
          responseSchema: MENTOR_IDEATION_SCHEMA
        })
      );
    });

    expect(screen.getByText('SolarMesh Pro')).toBeTruthy();
    expect(screen.getByText('Rural clinic managers')).toBeTruthy();
    expect(screen.getByText('Frequent power outages disrupt cold storage.')).toBeTruthy();
    expect(screen.getByText('Predictive solar battery balancing.')).toBeTruthy();
    expect(screen.getByText('React')).toBeTruthy();
    expect(screen.getByText('Firebase')).toBeTruthy();
    expect(screen.getByText('Deployable MVP in 36 hours.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));

    await waitFor(() => expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1));
    const savedArg = mockFirestore.saveProject.mock.calls[0][0] as Project;
    expect(savedArg.title).toBe('Original Solar App');
    expect(savedArg.targetUsers).toBe('Rural clinic managers');
    expect(savedArg.technologies).toEqual(['Vite', 'React', 'Firebase']);
    expect(savedArg.aiMentorApprovedSummary).toContain('Suggested Title: SolarMesh Pro');
    expect(savedArg.aiMentorApprovedSummary).toContain('Feasibility: Deployable MVP in 36 hours.');
  });

  it('warns before replacing an existing roadmap, survives malformed tasks, dedupes duplicates, and renders risks', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_roadmap', {
        roadmap: ['Milestone 1', 'Milestone 2'],
        tasks: [
          null,
          { role: 'missing title' },
          { title: 'Setup Repo', role: 'Dev', priority: 'high' },
          { title: 'Build Alerts', role: 'Backend', priority: 'high' },
          { title: 'Build Alerts', role: 'Duplicate', priority: 'low' }
        ],
        risks: ['Battery telemetry delay']
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /2\. Roadmap & Tasks/i }));
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    await waitFor(() => {
      expect(mockInference.executeHybridInference).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'mentor_roadmap',
          preferredMode: InferenceMode.PREFER_IN_CLOUD,
          responseSchema: MENTOR_ROADMAP_SCHEMA
        })
      );
    });

    expect(screen.getByText(/will replace your project’s existing roadmap/i)).toBeTruthy();
    expect(screen.getByText(/malformed fields were sanitized or dropped/i)).toBeTruthy();
    expect(screen.getByText('Battery telemetry delay')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));

    await waitFor(() => expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1));
    const savedArg = mockFirestore.saveProject.mock.calls[0][0] as Project;
    expect(savedArg.roadmap).toEqual(['Milestone 1', 'Milestone 2']);
    expect(savedArg.tasks).toHaveLength(2);
    expect(savedArg.tasks[1].title).toBe('Build Alerts (Backend)');
    expect(savedArg.aiMentorApprovedSummary).toContain('Risks: Battery telemetry delay');
    expect(await screen.findByText(/Existing roadmap was replaced/i)).toBeTruthy();
    expect(screen.getByText(/Skipped 1 duplicate task/i)).toBeTruthy();

    const duplicateKeyLogged = consoleErrorSpy.mock.calls.some((args) =>
      String(args[0] || '').includes('same key')
    );
    expect(duplicateKeyLogged).toBe(false);
    consoleErrorSpy.mockRestore();
  });

  it('renders and persists presentationOutline for mentor_pitch and clears stale results on tab switch', async () => {
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_pitch', {
        shortPitch: 'Offline-ready energy optimization.',
        presentationOutline: ['Slide 1: Context', 'Slide 2: Live Demo'],
        submissionImprovements: ['Verify demo URL']
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /3\. Pitch & Docs Polish/i }));
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    await waitFor(() => {
      expect(mockInference.executeHybridInference).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'mentor_pitch',
          preferredMode: InferenceMode.PREFER_ON_DEVICE,
          responseSchema: MENTOR_PITCH_SCHEMA
        })
      );
    });

    expect(screen.getByText('Slide 1: Context')).toBeTruthy();
    expect(screen.getByText('Slide 2: Live Demo')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    await waitFor(() => expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1));
    const savedArg = mockFirestore.saveProject.mock.calls[0][0] as Project;
    expect(savedArg.aiMentorApprovedSummary).toContain(
      'Presentation Outline:\n1. Slide 1: Context\n2. Slide 2: Live Demo'
    );

    // Switching tabs must clear stale pitch output
    fireEvent.click(screen.getByRole('button', { name: /1\. Idea & Problem Fit/i }));
    expect(screen.queryByText('Slide 1: Context')).toBeNull();
    expect(screen.queryByText(/Approved mentor output appended/i)).toBeNull();
  });

  it('rejects completely invalid runtime payloads even when executeHybridInference returned ok=true', async () => {
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_roadmap', {
        tasks: 'not-an-array',
        roadmap: [123, null]
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /2\. Roadmap & Tasks/i }));
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    expect(
      (await screen.findAllByText(/no valid roadmap, tasks, or risks/i)).length
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /Retry/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Approve & Append to Project/i })).toBeNull();
  });

  it('surfaces saveProject failure and blocks unverified email approval', async () => {
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        title: 'Test Idea',
        problemStatement: 'Real problem'
      })
    );
    mockFirestore.saveProject.mockRejectedValueOnce(new Error('Simulated Firestore write failure'));

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Test Idea');

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    expect(await screen.findByText(/Simulated Firestore write failure/i)).toBeTruthy();
    expect(screen.queryByText(/Approved mentor output appended/i)).toBeNull();

    // Remount with unverified email so component reads updated auth context
    cleanup();
    mockAuthState.emailVerified = false;
    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Test Idea');

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    expect(await screen.findByText(/ensure your email is verified/i)).toBeTruthy();
    expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1);
  });

  it('handles Arabic RTL workflow labels, roadmap replacement warning, and localized summary persistence', async () => {
    localStorage.setItem('hackmind_locale', 'ar');
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_roadmap', {
        roadmap: ['الخطوة الأولى', 'الخطوة الثانية'],
        tasks: [{ title: 'تطوير الواجهة', role: 'الواجهة الأمامية', priority: 'عالية' }],
        risks: ['تأخر التكامل مع الخادم']
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: /٢\. خارطة الطريق والمهام/ }));
    fireEvent.click(screen.getByRole('button', { name: /تشغيل المرشد الذكي/ }));

    expect(await screen.findByText(/سيستبدل خارطة الطريق الحالية/)).toBeTruthy();
    expect(screen.getByText('تأخر التكامل مع الخادم')).toBeTruthy();
    expect(screen.getByText(/\(عالية\)/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /اعتماد وإضافة إلى المشروع/ }));
    await waitFor(() => expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1));

    const savedArg = mockFirestore.saveProject.mock.calls[0][0] as Project;
    expect(savedArg.aiMentorApprovedSummary).toContain('المخاطر: تأخر التكامل مع الخادم');
    expect(savedArg.tasks[1].title).toBe('تطوير الواجهة (الواجهة الأمامية)');
  });

  it('shows truthful success and separate refresh warning when saveProject succeeds but listUserProjects refresh fails', async () => {
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        title: 'Saved Safely',
        problemStatement: 'Real outage issue'
      })
    );
    mockFirestore.listUserProjects
      .mockResolvedValueOnce([sampleProject])
      .mockRejectedValueOnce(new Error('Refresh timeout'));

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Saved Safely');

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));

    expect(
      await screen.findByText(/Approved mentor output appended to your Firestore project/i)
    ).toBeTruthy();
    expect(
      await screen.findByText(/refreshing the project list failed.*Do not append again/i)
    ).toBeTruthy();
    expect(screen.queryByText(/Failed to append AI Mentor output/i)).toBeNull();

    const savedBtn = screen.getByRole('button', { name: /Saved to Project/i }) as HTMLButtonElement;
    expect(savedBtn.disabled).toBe(true);
    fireEvent.click(savedBtn);
    expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1);
  });

  it('shows explicit capacity warnings when project is at 15 tasks or 15 technologies', async () => {
    const fullProject: Project = {
      ...sampleProject,
      roadmap: [],
      tasks: Array.from({ length: 15 }, (_, i) => ({
        id: `t_${i}`,
        title: `Existing Task ${i}`,
        assigneeName: 'Team',
        status: 'todo',
        dueDate: ''
      })),
      technologies: Array.from({ length: 15 }, (_, i) => `Tech ${i}`)
    };
    mockFirestore.listUserProjects.mockResolvedValue([fullProject]);
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_roadmap', {
        tasks: [{ title: 'Brand New Task', role: 'Backend', priority: 'high' }]
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /2\. Roadmap & Tasks/i }));
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    expect(
      await screen.findByText(/Project task limit \(15\) reached; 1 new task\(s\) cannot be appended/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    expect(
      await screen.findByText(/Project task limit \(15\) reached; 1 new task\(s\) could not be appended/i)
    ).toBeTruthy();
    expect(mockFirestore.saveProject).not.toHaveBeenCalled();

    // Technology capacity check
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        coreTechnologies: ['Extra Tech']
      })
    );
    fireEvent.click(screen.getByRole('button', { name: /1\. Idea & Problem Fit/i }));
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    expect(
      await screen.findByText(/Project technology limit \(15\) reached; 1 new technology item\(s\) cannot be added/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    expect(
      await screen.findByText(/Project technology limit \(15\) reached; 1 new technology item\(s\) could not be added/i)
    ).toBeTruthy();
    expect(mockFirestore.saveProject).not.toHaveBeenCalled();
  });

  it('does not refetch or reset selected project on locale switch and clears notices on project change', async () => {
    const secondProject: Project = {
      ...sampleProject,
      id: 'proj_2',
      title: 'Second Wind App'
    };
    mockFirestore.listUserProjects.mockResolvedValue([sampleProject, secondProject]);
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        title: 'Wind Forecast',
        problemStatement: 'Forecast error'
      })
    );

    function LocaleToggleHarness() {
      const { toggleLocale } = useLanguage();
      return (
        <>
          <button type="button" onClick={toggleLocale}>
            Toggle Locale
          </button>
          <AIMentorPage />
        </>
      );
    }

    render(
      <MemoryRouter>
        <LanguageProvider>
          <LocaleToggleHarness />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'proj_2' } });
    expect(select.value).toBe('proj_2');

    // Toggle EN -> AR -> EN: must not refetch or reset project selection
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Locale' }));
    expect(select.value).toBe('proj_2');
    expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Toggle Locale' }));
    expect(select.value).toBe('proj_2');
    expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1);

    // Save to proj_2, then switch back to proj_1 and confirm stale savedNotice clears
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Wind Forecast');
    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    expect(
      await screen.findByText(/Approved mentor output appended to your Firestore project/i)
    ).toBeTruthy();

    fireEvent.change(select, { target: { value: 'proj_1' } });
    expect(
      screen.queryByText(/Approved mentor output appended to your Firestore project/i)
    ).toBeNull();
  });

  it('keeps approval lock per project across A -> B -> A switches while allowing save to B', async () => {
    const secondProject: Project = {
      ...sampleProject,
      id: 'proj_2',
      title: 'Second Project'
    };
    mockFirestore.listUserProjects.mockResolvedValue([sampleProject, secondProject]);
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        title: 'Shared Idea',
        problemStatement: 'Shared problem'
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Shared Idea');

    // Approve on proj_1
    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    expect(
      (await screen.findByRole('button', { name: /Saved to Project/i }) as HTMLButtonElement)
        .disabled
    ).toBe(true);
    expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1);

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    // Switch to proj_2: button should be enabled for proj_2
    fireEvent.change(select, { target: { value: 'proj_2' } });
    expect(
      (screen.getByRole('button', { name: /Approve & Append to Project/i }) as HTMLButtonElement)
        .disabled
    ).toBe(false);

    // Switch back to proj_1: must STILL be locked as Saved to Project
    fireEvent.change(select, { target: { value: 'proj_1' } });
    const lockedBtn = screen.getByRole('button', { name: /Saved to Project/i }) as HTMLButtonElement;
    expect(lockedBtn.disabled).toBe(true);
    fireEvent.click(lockedBtn);
    expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1);
  });

  it('prevents duplicate saves on synchronous rapid double-clicks via useRef mutex', async () => {
    let resolveSave!: () => void;
    mockFirestore.saveProject.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        title: 'Mutex Idea',
        problemStatement: 'Race condition guard'
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Mutex Idea');

    const approveBtn = screen.getByRole('button', { name: /Approve & Append to Project/i });
    fireEvent.click(approveBtn);
    fireEvent.click(approveBtn);

    expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1);
    resolveSave();
    expect(
      await screen.findByRole('button', { name: /Saved to Project/i })
    ).toBeTruthy();
  });

  it('supports standalone mode with no project selected across locale switches and hides Approve & Append', async () => {
    mockFirestore.listUserProjects.mockResolvedValue([sampleProject]);
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_ideation', {
        title: 'Standalone Idea',
        problemStatement: 'Independent draft'
      })
    );

    function StandaloneHarness() {
      const { toggleLocale } = useLanguage();
      return (
        <>
          <button type="button" onClick={toggleLocale}>
            Toggle Locale
          </button>
          <AIMentorPage />
        </>
      );
    }

    render(
      <MemoryRouter>
        <LanguageProvider>
          <StandaloneHarness />
        </LanguageProvider>
      </MemoryRouter>
    );

    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: '' } });
    expect(select.value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: /Toggle Locale/i }));
    expect(select.value).toBe('');
    expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Toggle Locale/i }));
    expect(select.value).toBe('');

    fireEvent.change(
      screen.getByPlaceholderText(/Describe your hackathon idea/i),
      { target: { value: 'Independent solar microgrid concept' } }
    );
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Standalone Idea');
    expect(screen.queryByRole('button', { name: /Approve & Append to Project/i })).toBeNull();
  });

  it('reports partial task capacity skip feedback when saving 3 new tasks onto a 14-task project', async () => {
    const nearlyFullProject: Project = {
      ...sampleProject,
      roadmap: [],
      tasks: Array.from({ length: 14 }, (_, i) => ({
        id: `t_${i}`,
        title: `Existing Task ${i}`,
        assigneeName: 'Team',
        status: 'todo',
        dueDate: ''
      }))
    };
    mockFirestore.listUserProjects.mockResolvedValue([nearlyFullProject]);
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_roadmap', {
        tasks: [
          { title: 'New Task 1', role: 'BE', priority: 'high' },
          { title: 'New Task 2', role: 'FE', priority: 'medium' },
          { title: 'New Task 3', role: 'QA', priority: 'low' }
        ]
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /2\. Roadmap & Tasks/i }));
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));

    expect(
      await screen.findByText(/Project task limit \(15\) reached; 2 new task\(s\) cannot be appended/i)
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    await waitFor(() => expect(mockFirestore.saveProject).toHaveBeenCalledTimes(1));

    const savedArg = mockFirestore.saveProject.mock.calls[0][0] as Project;
    expect(savedArg.tasks).toHaveLength(15);
    expect(
      await screen.findByText(/Could not append 2 new task\(s\) because the 15-task limit has been reached/i)
    ).toBeTruthy();
  });

  it('does not show roadmap replacement warning when incoming roadmap matches existing roadmap and avoids duplicate refreshWarning wording', async () => {
    mockFirestore.listUserProjects
      .mockResolvedValueOnce([sampleProject])
      .mockRejectedValueOnce('plain-non-error');
    mockInference.executeHybridInference.mockResolvedValue(
      makeSuccessResult('mentor_roadmap', {
        roadmap: ['Existing Step A'],
        risks: ['Network jitter']
      })
    );

    renderMentor();
    await waitFor(() => expect(mockFirestore.listUserProjects).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /2\. Roadmap & Tasks/i }));
    fireEvent.click(screen.getByRole('button', { name: /Run AI Mentor/i }));
    await screen.findByText('Network jitter');

    expect(screen.queryByText(/will replace your project’s existing roadmap/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Approve & Append to Project/i }));
    const warning = await screen.findByText(/Your changes were saved, but refreshing the project list failed/i);
    const occurrences = (warning.textContent || '').match(/Do not append again to avoid duplicates/gi) || [];
    expect(occurrences).toHaveLength(1);
  });
});
