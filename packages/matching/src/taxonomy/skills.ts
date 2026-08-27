import type { SkillCategory } from '@jobos/shared';

export interface SkillDefinition {
  /** Display name and the key used everywhere downstream. */
  canonical: string;
  category: SkillCategory;
  /** Surface forms found in job text. Matched case-insensitively on word boundaries. */
  aliases: string[];
  /**
   * Skills that partially satisfy this one. Used for "partial match" credit:
   * NestJS experience is genuine evidence toward a "Node.js backend" ask.
   */
  related?: string[];
  /** Weight multiplier — a language matters more than a minor library. */
  weight?: number;
}

/**
 * The skill dictionary the analyser matches job descriptions against.
 *
 * Kept explicit rather than learned, so a score can always be traced to a
 * concrete term in the posting. Aliases matter more than breadth here: missing
 * "Postgres" as an alias for PostgreSQL silently costs real matches.
 */
export const SKILL_DEFINITIONS: SkillDefinition[] = [
  // ---- Languages -------------------------------------------------------
  { canonical: 'TypeScript', category: 'language', aliases: ['typescript', 'ts'], weight: 1.3 },
  {
    canonical: 'JavaScript',
    category: 'language',
    aliases: ['javascript', 'js', 'ecmascript', 'es6'],
    weight: 1.2,
  },
  { canonical: 'Python', category: 'language', aliases: ['python', 'python3'], weight: 1.2 },
  {
    canonical: 'SQL',
    category: 'language',
    aliases: ['sql', 't-sql', 'tsql', 'pl/sql', 'plsql'],
    weight: 1.1,
  },
  { canonical: 'Java', category: 'language', aliases: ['java'], weight: 1 },
  { canonical: 'C#', category: 'language', aliases: ['c#', 'csharp', 'c sharp'], weight: 1 },
  { canonical: 'C++', category: 'language', aliases: ['c++', 'cpp'], weight: 0.9 },
  { canonical: 'Go', category: 'language', aliases: ['golang', 'go lang'], weight: 1 },
  { canonical: 'Rust', category: 'language', aliases: ['rust'], weight: 0.9 },
  { canonical: 'Ruby', category: 'language', aliases: ['ruby'], weight: 0.9 },
  { canonical: 'PHP', category: 'language', aliases: ['php'], weight: 0.8 },
  { canonical: 'Swift', category: 'language', aliases: ['swift', 'swiftui'], weight: 0.8 },
  { canonical: 'Kotlin', category: 'language', aliases: ['kotlin'], weight: 0.8 },
  { canonical: 'Dart', category: 'language', aliases: ['dart'], weight: 0.7 },
  { canonical: 'Scala', category: 'language', aliases: ['scala'], weight: 0.7 },
  {
    canonical: 'Bash',
    category: 'language',
    aliases: ['bash', 'shell scripting', 'shell script'],
    weight: 0.6,
  },
  {
    canonical: 'HTML/CSS',
    category: 'language',
    aliases: ['html', 'html5', 'css', 'css3', 'scss', 'sass'],
    weight: 0.7,
  },

  // ---- Backend / frameworks -------------------------------------------
  {
    canonical: 'Node.js',
    category: 'backend',
    aliases: ['node.js', 'nodejs', 'node js', 'node'],
    related: ['Express', 'NestJS', 'Fastify'],
    weight: 1.3,
  },
  {
    canonical: 'Express',
    category: 'backend',
    aliases: ['express.js', 'expressjs', 'express'],
    related: ['Node.js'],
    weight: 0.9,
  },
  {
    canonical: 'NestJS',
    category: 'backend',
    aliases: ['nestjs', 'nest.js'],
    related: ['Node.js'],
    weight: 0.9,
  },
  {
    canonical: 'Fastify',
    category: 'backend',
    aliases: ['fastify'],
    related: ['Node.js'],
    weight: 0.9,
  },
  {
    canonical: 'REST APIs',
    category: 'backend',
    aliases: ['rest api', 'rest apis', 'restful', 'rest', 'restful api'],
    weight: 1.2,
  },
  { canonical: 'GraphQL', category: 'backend', aliases: ['graphql', 'apollo'], weight: 0.9 },
  {
    canonical: 'gRPC',
    category: 'backend',
    aliases: ['grpc', 'protobuf', 'protocol buffers'],
    weight: 0.8,
  },
  {
    canonical: 'Microservices',
    category: 'backend',
    aliases: ['microservice', 'microservices', 'service oriented architecture', 'soa'],
    weight: 1.1,
  },
  {
    canonical: 'Distributed Systems',
    category: 'backend',
    aliases: ['distributed system', 'distributed systems', 'distributed computing'],
    weight: 1.2,
  },
  {
    canonical: 'Event-Driven Architecture',
    category: 'backend',
    aliases: [
      'event driven',
      'event-driven',
      'event sourcing',
      'pub/sub',
      'publish subscribe',
      'message queue',
      'message broker',
    ],
    weight: 1,
  },
  {
    canonical: 'Django',
    category: 'backend',
    aliases: ['django'],
    related: ['Python'],
    weight: 0.8,
  },
  {
    canonical: 'Flask',
    category: 'backend',
    aliases: ['flask', 'fastapi'],
    related: ['Python'],
    weight: 0.8,
  },
  {
    canonical: 'Spring',
    category: 'backend',
    aliases: ['spring boot', 'spring framework', 'springboot'],
    related: ['Java'],
    weight: 0.8,
  },
  {
    canonical: '.NET',
    category: 'backend',
    aliases: ['.net', 'dotnet', 'asp.net', '.net core'],
    related: ['C#'],
    weight: 0.8,
  },
  {
    canonical: 'Rails',
    category: 'backend',
    aliases: ['ruby on rails', 'rails'],
    related: ['Ruby'],
    weight: 0.7,
  },

  // ---- Queues / caching -----------------------------------------------
  {
    canonical: 'Redis',
    category: 'infrastructure',
    aliases: ['redis', 'elasticache'],
    weight: 1.1,
  },
  {
    canonical: 'BullMQ',
    category: 'infrastructure',
    aliases: ['bullmq', 'bull queue', 'bull'],
    related: ['Redis', 'Node.js'],
    weight: 0.8,
  },
  {
    canonical: 'Kafka',
    category: 'infrastructure',
    aliases: ['kafka', 'apache kafka'],
    related: ['Event-Driven Architecture'],
    weight: 0.9,
  },
  {
    canonical: 'RabbitMQ',
    category: 'infrastructure',
    aliases: ['rabbitmq', 'amqp'],
    related: ['Event-Driven Architecture'],
    weight: 0.8,
  },
  {
    canonical: 'Celery',
    category: 'infrastructure',
    aliases: ['celery'],
    related: ['Python'],
    weight: 0.6,
  },
  {
    canonical: 'SQS',
    category: 'infrastructure',
    aliases: ['sqs', 'amazon sqs'],
    related: ['AWS'],
    weight: 0.7,
  },

  // ---- Databases -------------------------------------------------------
  {
    canonical: 'PostgreSQL',
    category: 'database',
    aliases: ['postgresql', 'postgres', 'psql', 'rds postgres'],
    related: ['SQL'],
    weight: 1.3,
  },
  {
    canonical: 'MySQL',
    category: 'database',
    aliases: ['mysql', 'mariadb'],
    related: ['SQL'],
    weight: 0.9,
  },
  {
    canonical: 'SQL Server',
    category: 'database',
    aliases: ['sql server', 'mssql', 'microsoft sql server'],
    related: ['SQL'],
    weight: 0.8,
  },
  {
    canonical: 'MongoDB',
    category: 'database',
    aliases: ['mongodb', 'mongo', 'dynamodb', 'nosql'],
    weight: 0.8,
  },
  { canonical: 'SQLite', category: 'database', aliases: ['sqlite'], related: ['SQL'], weight: 0.6 },
  {
    canonical: 'Prisma',
    category: 'database',
    aliases: ['prisma'],
    related: ['TypeScript'],
    weight: 0.7,
  },
  {
    canonical: 'Database Design',
    category: 'database',
    aliases: [
      'database design',
      'data modeling',
      'data modelling',
      'schema design',
      'relational database',
    ],
    weight: 1,
  },
  {
    canonical: 'Elasticsearch',
    category: 'database',
    aliases: ['elasticsearch', 'opensearch', 'elastic search'],
    weight: 0.7,
  },

  // ---- Frontend --------------------------------------------------------
  {
    canonical: 'React',
    category: 'frontend',
    aliases: ['react', 'react.js', 'reactjs'],
    weight: 1.2,
  },
  {
    canonical: 'Next.js',
    category: 'frontend',
    aliases: ['next.js', 'nextjs'],
    related: ['React'],
    weight: 1,
  },
  {
    canonical: 'Vue',
    category: 'frontend',
    aliases: ['vue', 'vue.js', 'vuejs', 'nuxt'],
    weight: 0.7,
  },
  { canonical: 'Angular', category: 'frontend', aliases: ['angular', 'angularjs'], weight: 0.6 },
  {
    canonical: 'Tailwind CSS',
    category: 'frontend',
    aliases: ['tailwind', 'tailwind css'],
    weight: 0.6,
  },
  {
    canonical: 'React Native',
    category: 'frontend',
    aliases: ['react native'],
    related: ['React'],
    weight: 0.7,
  },
  {
    canonical: 'Flutter',
    category: 'frontend',
    aliases: ['flutter'],
    related: ['Dart'],
    weight: 0.7,
  },

  // ---- Infrastructure / DevOps ----------------------------------------
  {
    canonical: 'Docker',
    category: 'infrastructure',
    aliases: ['docker', 'docker compose', 'containerization', 'containers'],
    weight: 1.2,
  },
  {
    canonical: 'Kubernetes',
    category: 'infrastructure',
    aliases: ['kubernetes', 'k8s', 'eks', 'gke', 'aks', 'helm'],
    weight: 1,
  },
  {
    canonical: 'CI/CD',
    category: 'infrastructure',
    aliases: [
      'ci/cd',
      'cicd',
      'continuous integration',
      'continuous delivery',
      'continuous deployment',
    ],
    weight: 1.1,
  },
  {
    canonical: 'GitHub Actions',
    category: 'infrastructure',
    aliases: ['github actions', 'gh actions'],
    related: ['CI/CD'],
    weight: 0.8,
  },
  {
    canonical: 'Jenkins',
    category: 'infrastructure',
    aliases: ['jenkins'],
    related: ['CI/CD'],
    weight: 0.6,
  },
  {
    canonical: 'Terraform',
    category: 'infrastructure',
    aliases: ['terraform', 'infrastructure as code', 'iac', 'pulumi', 'cloudformation'],
    weight: 0.9,
  },
  {
    canonical: 'Linux',
    category: 'infrastructure',
    aliases: ['linux', 'unix', 'ubuntu', 'debian', 'rhel', 'centos'],
    weight: 1,
  },
  {
    canonical: 'Git',
    category: 'infrastructure',
    aliases: ['git', 'version control', 'github', 'gitlab', 'bitbucket'],
    weight: 0.8,
  },
  {
    canonical: 'Observability',
    category: 'infrastructure',
    aliases: [
      'observability',
      'monitoring',
      'datadog',
      'prometheus',
      'grafana',
      'opentelemetry',
      'new relic',
      'sentry',
      'structured logging',
    ],
    weight: 0.9,
  },
  {
    canonical: 'Nginx',
    category: 'infrastructure',
    aliases: ['nginx', 'load balancer', 'reverse proxy'],
    weight: 0.6,
  },

  // ---- Cloud -----------------------------------------------------------
  {
    canonical: 'AWS',
    category: 'cloud',
    aliases: ['aws', 'amazon web services', 'ec2', 's3', 'lambda', 'cloudwatch'],
    weight: 1.2,
  },
  { canonical: 'Azure', category: 'cloud', aliases: ['azure', 'microsoft azure'], weight: 1 },
  {
    canonical: 'GCP',
    category: 'cloud',
    aliases: ['gcp', 'google cloud', 'google cloud platform', 'bigquery'],
    weight: 0.9,
  },
  { canonical: 'Vercel', category: 'cloud', aliases: ['vercel', 'netlify'], weight: 0.5 },
  {
    canonical: 'Serverless',
    category: 'cloud',
    aliases: ['serverless', 'lambda functions', 'cloud functions'],
    weight: 0.7,
  },

  // ---- AI / automation -------------------------------------------------
  {
    canonical: 'LLM APIs',
    category: 'ai',
    aliases: [
      'llm',
      'llms',
      'large language model',
      'openai',
      'anthropic',
      'claude',
      'gpt-4',
      'gpt4',
      'chatgpt',
      'gemini',
      'llm api',
    ],
    weight: 1.4,
  },
  {
    canonical: 'AI Integration',
    category: 'ai',
    aliases: [
      'ai integration',
      'ai-powered',
      'ai powered',
      'genai',
      'generative ai',
      'ai features',
      'ai product',
    ],
    weight: 1.3,
  },
  {
    canonical: 'Prompt Engineering',
    category: 'ai',
    aliases: ['prompt engineering', 'prompting', 'prompt design'],
    related: ['LLM APIs'],
    weight: 1,
  },
  {
    canonical: 'RAG',
    category: 'ai',
    aliases: [
      'rag',
      'retrieval augmented generation',
      'vector database',
      'embeddings',
      'pinecone',
      'pgvector',
      'semantic search',
    ],
    weight: 1,
  },
  {
    canonical: 'AI Agents',
    category: 'ai',
    aliases: [
      'ai agent',
      'ai agents',
      'agentic',
      'agent framework',
      'langchain',
      'llamaindex',
      'mcp',
    ],
    related: ['LLM APIs'],
    weight: 1.1,
  },
  {
    canonical: 'Workflow Automation',
    category: 'ai',
    aliases: [
      'workflow automation',
      'process automation',
      'business process automation',
      'rpa',
      'n8n',
      'zapier',
      'make.com',
      'automation workflows',
    ],
    weight: 1.3,
  },
  {
    canonical: 'Machine Learning',
    category: 'ai',
    aliases: [
      'machine learning',
      'ml models',
      'deep learning',
      'pytorch',
      'tensorflow',
      'scikit-learn',
    ],
    weight: 0.7,
  },

  // ---- Integration / enterprise ---------------------------------------
  {
    canonical: 'Systems Integration',
    category: 'domain',
    aliases: [
      'systems integration',
      'system integration',
      'integrations',
      'third-party integration',
      'third party integration',
      'api integration',
      'middleware',
    ],
    weight: 1.3,
  },
  { canonical: 'Webhooks', category: 'backend', aliases: ['webhook', 'webhooks'], weight: 0.8 },
  {
    canonical: 'ETL',
    category: 'domain',
    aliases: ['etl', 'elt', 'data pipeline', 'data pipelines', 'data ingestion'],
    weight: 0.8,
  },
  {
    canonical: 'ERP',
    category: 'domain',
    aliases: ['erp', 'enterprise resource planning', 'netsuite', 'sap', 'epicor', 'infor'],
    weight: 0.9,
  },
  {
    canonical: 'Dynamics 365',
    category: 'domain',
    aliases: ['dynamics 365', 'dynamics365', 'd365', 'microsoft dynamics'],
    related: ['ERP'],
    weight: 0.8,
  },
  {
    canonical: 'Prophet 21',
    category: 'domain',
    aliases: ['prophet 21', 'prophet21', 'p21', 'epicor p21'],
    related: ['ERP'],
    weight: 0.8,
  },
  {
    canonical: 'Salesforce',
    category: 'domain',
    aliases: ['salesforce', 'apex', 'sfdc'],
    weight: 0.6,
  },
  {
    canonical: 'Data Migration',
    category: 'domain',
    aliases: ['data migration', 'system migration', 'platform migration', 'legacy migration'],
    weight: 1,
  },
  {
    canonical: 'UAT',
    category: 'practice',
    aliases: ['uat', 'user acceptance testing', 'acceptance testing'],
    weight: 0.9,
  },

  // ---- Practices -------------------------------------------------------
  {
    canonical: 'System Design',
    category: 'practice',
    aliases: [
      'system design',
      'software architecture',
      'architectural design',
      'solution architecture',
      'technical architecture',
    ],
    weight: 1.2,
  },
  {
    canonical: 'Testing',
    category: 'practice',
    aliases: [
      'unit testing',
      'unit tests',
      'integration testing',
      'test coverage',
      'jest',
      'vitest',
      'pytest',
      'automated testing',
      'tdd',
    ],
    weight: 1,
  },
  {
    canonical: 'Agile',
    category: 'practice',
    aliases: ['agile', 'scrum', 'kanban', 'sprint planning'],
    weight: 0.7,
  },
  {
    canonical: 'Code Review',
    category: 'practice',
    aliases: ['code review', 'peer review', 'pull request'],
    weight: 0.7,
  },
  {
    canonical: 'Technical Documentation',
    category: 'practice',
    aliases: ['technical documentation', 'documentation', 'runbook', 'sop'],
    weight: 0.7,
  },
  {
    canonical: 'Production Support',
    category: 'practice',
    aliases: [
      'production support',
      'on-call',
      'on call',
      'incident response',
      'incident management',
      'troubleshooting',
    ],
    weight: 0.9,
  },
  {
    canonical: 'SDLC Ownership',
    category: 'practice',
    aliases: [
      'sdlc',
      'software development lifecycle',
      'end-to-end ownership',
      'end to end delivery',
      'full lifecycle',
    ],
    weight: 1,
  },
  {
    canonical: 'Security',
    category: 'practice',
    aliases: [
      'application security',
      'secure coding',
      'authentication',
      'authorization',
      'oauth',
      'jwt',
      'rbac',
      'encryption',
    ],
    weight: 0.9,
  },
  {
    canonical: 'Performance Optimization',
    category: 'practice',
    aliases: [
      'performance optimization',
      'performance tuning',
      'scalability',
      'caching strategy',
      'query optimization',
    ],
    weight: 0.9,
  },
  {
    canonical: 'Stakeholder Management',
    category: 'practice',
    aliases: [
      'stakeholder management',
      'cross-functional',
      'cross functional',
      'vendor coordination',
      'client facing',
      'customer facing',
    ],
    weight: 0.8,
  },
  {
    canonical: 'Project Management',
    category: 'practice',
    aliases: [
      'project management',
      'program management',
      'delivery management',
      'roadmap planning',
      'jira',
    ],
    weight: 0.8,
  },
  {
    canonical: 'Requirements Gathering',
    category: 'practice',
    aliases: [
      'requirements gathering',
      'requirements analysis',
      'business requirements',
      'discovery sessions',
    ],
    weight: 0.8,
  },
];

const canonicalIndex = new Map<string, SkillDefinition>();
for (const def of SKILL_DEFINITIONS) {
  canonicalIndex.set(def.canonical.toLowerCase(), def);
}

export function findSkill(name: string): SkillDefinition | undefined {
  const key = name.trim().toLowerCase();
  const direct = canonicalIndex.get(key);
  if (direct) return direct;
  return SKILL_DEFINITIONS.find((d) => d.aliases.includes(key));
}

export function skillWeight(canonical: string): number {
  return findSkill(canonical)?.weight ?? 1;
}

/** Skills that count as evidence of backend / architecture depth. */
export const BACKEND_ARCHITECTURE_SKILLS = new Set([
  'Node.js',
  'Fastify',
  'NestJS',
  'Express',
  'REST APIs',
  'GraphQL',
  'gRPC',
  'Microservices',
  'Distributed Systems',
  'Event-Driven Architecture',
  'PostgreSQL',
  'MySQL',
  'SQL Server',
  'Redis',
  'BullMQ',
  'Kafka',
  'RabbitMQ',
  'Docker',
  'Kubernetes',
  'System Design',
  'Database Design',
  'SQL',
  'Performance Optimization',
  'Observability',
  'Webhooks',
  'Serverless',
  'SQS',
]);

/** Skills that count as evidence of AI / automation relevance. */
export const AI_AUTOMATION_SKILLS = new Set([
  'LLM APIs',
  'AI Integration',
  'Prompt Engineering',
  'RAG',
  'AI Agents',
  'Workflow Automation',
  'Machine Learning',
  'Systems Integration',
  'Webhooks',
  'ETL',
]);
