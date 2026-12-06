export interface NavItem {
  title: string;
  label: string;
  name: string;
  href?: string;
  description?: string;
  children?: NavItem[];
  items?: NavItem[];
  external?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  {
    title: 'Start Learning',
    label: 'Start Learning',
    name: 'Start Learning',
    children: [
      {
        title: 'Courses',
        label: 'Courses',
        name: 'Courses',
        href: '/courses',
        description: 'Interactive courses to master modern full-stack web development.',
      },
      {
        title: 'Roadmaps',
        label: 'Roadmaps',
        name: 'Roadmaps',
        href: '/roadmaps',
        description: 'Step-by-step guides to help you navigate your learning journey.',
      },
      {
        title: 'Flashcards',
        label: 'Flashcards',
        name: 'Flashcards',
        href: '/flashcards',
        description: 'Revise concepts and test your knowledge with interactive flashcards.',
      },
    ],
    items: [
      {
        title: 'Courses',
        label: 'Courses',
        name: 'Courses',
        href: '/courses',
        description: 'Interactive courses to master modern full-stack web development.',
      },
      {
        title: 'Roadmaps',
        label: 'Roadmaps',
        name: 'Roadmaps',
        href: '/roadmaps',
        description: 'Step-by-step guides to help you navigate your learning journey.',
      },
      {
        title: 'Flashcards',
        label: 'Flashcards',
        name: 'Flashcards',
        href: '/flashcards',
        description: 'Revise concepts and test your knowledge with interactive flashcards.',
      },
    ],
  },
  {
    title: 'Community Engagements',
    label: 'Community Engagements',
    name: 'Community Engagements',
    children: [
      {
        title: 'Project Collaboration',
        label: 'Project Collaboration',
        name: 'Project Collaboration',
        href: '/projects',
        description: 'Collaborate with the community on real-world projects and build your portfolio.',
      },
      {
        title: 'Discord',
        label: 'Discord',
        name: 'Discord',
        href: 'https://discord.gg/R8nwsBm',
        external: true,
        description: 'Join our vibrant Discord community of developers and learners.',
      },
      {
        title: 'Events',
        label: 'Events',
        name: 'Events',
        href: '/events',
        description: 'Join upcoming meetups, webinars, and live community sessions.',
      },
    ],
    items: [
      {
        title: 'Project Collaboration',
        label: 'Project Collaboration',
        name: 'Project Collaboration',
        href: '/projects',
        description: 'Collaborate with the community on real-world projects and build your portfolio.',
      },
      {
        title: 'Discord',
        label: 'Discord',
        name: 'Discord',
        href: 'https://discord.gg/R8nwsBm',
        external: true,
        description: 'Join our vibrant Discord community of developers and learners.',
      },
      {
        title: 'Events',
        label: 'Events',
        name: 'Events',
        href: '/events',
        description: 'Join upcoming meetups, webinars, and live community sessions.',
      },
    ],
  },
  {
    title: 'Articles',
    label: 'Articles',
    name: 'Articles',
    href: '/articles',
  },
];

export const navItems = NAV_ITEMS;
export const navigation = NAV_ITEMS;
export default NAV_ITEMS;
