import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'yaml';

interface ActionStep {
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

const root = path.join(__dirname, '../..');
const action = parse(fs.readFileSync(path.join(root, 'action.yml'), 'utf8')) as {
  inputs: Record<string, unknown>;
  runs: { steps: ActionStep[] };
};
const steps = action.runs.steps;
const env = Object.assign({}, ...steps.map((step) => step.env ?? {})) as Record<string, string>;
const stepInputs = JSON.stringify(steps.map((step) => step.with ?? {}));

// Input names the script reads, from core.getInput('name_with_underscores').
const srcDir = path.join(root, 'src');
const readInputs = [
  ...new Set(
    fs
      .readdirSync(srcDir)
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => [
        ...fs
          .readFileSync(path.join(srcDir, file), 'utf8')
          .matchAll(/core\.getInput\('([a-z0-9_]+)'\)/g),
      ])
      .map((match) => match[1]),
  ),
];

const expression = (input: string) => `\${{ inputs.${input} }}`;

describe('action.yml inputs', () => {
  it.each(Object.keys(action.inputs))('%s is used by a step', (name) => {
    const envName = `INPUT_${name.toUpperCase().replace(/-/g, '_')}`;
    expect(env[envName] === expression(name) || stepInputs.includes(expression(name))).toBe(true);
  });

  // A composite action passes inputs to the script only through env, and
  // core.getInput('a_b') reads INPUT_A_B. Without that mapping the script
  // silently gets an empty value.
  it.each(readInputs)('%s read by the script is mapped to its env variable', (name) => {
    const input = name.replace(/_/g, '-');
    expect(Object.keys(action.inputs)).toContain(input);
    expect(env[`INPUT_${name.toUpperCase()}`]).toBe(expression(input));
  });
});
