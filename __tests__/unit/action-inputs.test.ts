import * as fs from 'fs';
import * as path from 'path';
import { parse } from 'yaml';

interface ActionStep {
  name?: string;
  if?: string;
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

// Input names the script reads, from every core.getInput('...') literal.
const srcDir = path.join(root, 'src');
const readInputs = [
  ...new Set(
    fs
      .readdirSync(srcDir)
      .filter((file) => file.endsWith('.ts'))
      .flatMap((file) => [
        ...fs
          .readFileSync(path.join(srcDir, file), 'utf8')
          .matchAll(/core\.getInput\('([^']+)'\)/g),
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
  // getInput does not turn hyphens into underscores: getInput('a-b') reads
  // INPUT_A-B, which the composite action never sets.
  it.each(readInputs)('%s read by the script is mapped to its env variable', (name) => {
    expect(name).toMatch(/^[a-z0-9_]+$/);
    const input = name.replace(/_/g, '-');
    expect(Object.keys(action.inputs)).toContain(input);
    expect(env[`INPUT_${name.toUpperCase()}`]).toBe(expression(input));
  });

  // A tolerated error (behavior-on-error warn or silent) can stop the run
  // before report-json-path is set, and upload-artifact fails on an empty
  // path. A report written before the error is still uploaded.
  it('uploads after a tolerated error only when the report exists', () => {
    const upload = steps.find((step) => step.name === 'Upload cost report');
    expect(upload?.if).toBe(
      "inputs.generate-artifact == 'true' && (steps.run.outputs.tolerated-error != 'true' || steps.run.outputs.report-json-path != '')",
    );
    expect(fs.readFileSync(path.join(srcDir, 'errors.ts'), 'utf8')).toContain(
      "core.setOutput('tolerated-error', 'true')",
    );
  });
});
