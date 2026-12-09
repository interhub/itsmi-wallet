import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** The file that checks the seed after all other files have run. */
const LAST_FILE = 'seed-untouched.test.ts';

/** Default ordering, except that the seed check always runs last. */
export default class LastFileSequencer extends BaseSequencer {
  async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    return [
      ...sorted.filter((spec) => !spec.moduleId.endsWith(LAST_FILE)),
      ...sorted.filter((spec) => spec.moduleId.endsWith(LAST_FILE)),
    ];
  }
}
