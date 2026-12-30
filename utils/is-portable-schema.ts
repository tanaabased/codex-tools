export default function isPortableSchema(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith('https://agent-plugins.org/schemas/');
}
