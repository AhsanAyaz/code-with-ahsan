import { describe, it, expect } from 'vitest';
import { NAV_ITEMS } from '../constants/navigation';

describe('Header navigation configuration', () => {
  it('does not include Projects under Start Learning', () => {
    const startLearning = NAV_ITEMS.find(
      (item) => item.title === 'Start Learning' || item.label === 'Start Learning'
    );
    expect(startLearning).toBeDefined();

    const children = startLearning?.children || startLearning?.items || [];
    const projectsOption = children.find(
      (child) => child.title === 'Projects' || child.label === 'Projects'
    );
    expect(projectsOption).toBeUndefined();
  });

  it('includes Project Collaboration under Community Engagements pointing to /projects', () => {
    const community = NAV_ITEMS.find(
      (item) => item.title === 'Community Engagements' || item.label === 'Community Engagements'
    );
    expect(community).toBeDefined();

    const children = community?.children || community?.items || [];
    const projectCollab = children.find(
      (child) =>
        child.title === 'Project Collaboration' ||
        child.label === 'Project Collaboration' ||
        child.name === 'Project Collaboration'
    );
    expect(projectCollab).toBeDefined();
    expect(projectCollab?.href).toBe('/projects');
  });
});
