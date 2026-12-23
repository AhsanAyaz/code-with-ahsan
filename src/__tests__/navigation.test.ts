import { describe, it, expect } from 'vitest';
import headerNavLinks, {
  START_LEARNING_LINKS,
  COMMUNITY_LINKS,
} from '@/data/headerNavLinks';

describe('Header navigation configuration (src/data/headerNavLinks.js)', () => {
  it('does not include Projects under Start learning', () => {
    const projectsOption = START_LEARNING_LINKS.find(
      (link) => link.href === '/projects' || link.title === 'Projects'
    );
    expect(projectsOption).toBeUndefined();
  });

  it('includes Project Collaboration under Community Engagements pointing to /projects', () => {
    const projectCollab = COMMUNITY_LINKS.find((link) => link.href === '/projects');
    expect(projectCollab).toBeDefined();
    expect(projectCollab?.title).toBe('Project Collaboration');
  });

  it('uses Project Collaboration label in mobile headerNavLinks', () => {
    const mobileProjectsLink = headerNavLinks.find((link) => link.href === '/projects');
    expect(mobileProjectsLink).toBeDefined();
    expect(mobileProjectsLink?.title).toBe('Project Collaboration');
  });
});
