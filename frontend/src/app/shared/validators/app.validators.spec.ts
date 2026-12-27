import { FormControl, FormGroup } from '@angular/forms';
import { matchPasswordsValidator, strongPasswordValidator } from './app.validators';

describe('password validators', () => {
  it('lists every missing password rule', () => {
    const errors = (value: string) => Object.keys(strongPasswordValidator(new FormControl(value)) ?? {});
    expect(errors('Passw0rd')).toEqual([]);
    expect(errors('')).toEqual([]);
    expect(errors('abc')).toEqual(['minlength', 'noUppercase', 'noNumber']);
    expect(errors('PASSW0RD')).toEqual(['noLowercase']);
  });

  it('compares the two passwords once both are filled in', () => {
    const check = (pw: string, confirm: string) =>
      matchPasswordsValidator('pw', 'confirm')(new FormGroup({ pw: new FormControl(pw), confirm: new FormControl(confirm) }));
    expect(check('a', 'b')).toEqual({ passwordMismatch: true });
    expect(check('a', 'a')).toBeNull();
    expect(check('a', '')).toBeNull();
  });
});
