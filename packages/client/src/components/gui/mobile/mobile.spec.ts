import { afterEach, describe, expect, it, vi } from 'vitest';
import { Container, h, signal, JoystickControls } from 'canvasengine';
import { TestBed } from 'canvasengine/testing';
import Mobile from './mobile.ce';

const state = vi.hoisted(() => ({ engine: null as any }));
vi.mock('../../../core/inject', () => ({ inject: () => state.engine }));

let root: any;
afterEach(() => {
  root?.destroy();
  vi.useRealTimers();
});

async function setup() {
  document.body.innerHTML = '<div id="root"></div>';
  const controls = new JoystickControls();
  const move = vi.fn();
  const release = vi.fn();
  controls.setInputs({
    down: { bind: 'down', repeat: true, keyDown: move, keyUp: release },
    right: { bind: 'right', repeat: true, keyDown: move, keyUp: release },
  });
  state.engine = { activeKeyboardControls: signal({ joystick: controls }) };
  let joystick: any;
  root = await TestBed.createComponent(Mobile, { data: signal({
    components: { joystick: (props: any) => { joystick = props; return h(Container); } },
    buttons: { action: false, back: false },
  }) });
  await vi.waitFor(() => expect(joystick).toBeDefined());
  vi.useFakeTimers();
  return { controls, move, release, joystick };
}

describe('held mobile joystick', () => {
  it('continues moving for 30 seconds without new pointer changes', async () => {
    const { move, release, joystick } = await setup();
    joystick.onChange({ direction: 'bottom', power: 0.8, angle: 270 });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(move).toHaveBeenCalledTimes(601);
    expect(move.mock.calls.every(([, payload]) => payload.power === 0.8)).toBe(true);
    joystick.onEnd();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(move).toHaveBeenCalledTimes(601);
    expect(release).toHaveBeenCalledOnce();
  });

  it('preserves power when changing direction and then holding still', async () => {
    const { move, joystick } = await setup();
    joystick.onChange({ direction: 'bottom', power: 0.8, angle: 270 });
    await vi.advanceTimersByTimeAsync(3_000);
    joystick.onChange({ direction: 'right', power: 0.6, angle: 0 });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(move.mock.lastCall?.[1]).toEqual({ power: 0.6 });
  });

  it('stops repeating when the joystick returns to its dead zone', async () => {
    const { move, release, joystick } = await setup();
    joystick.onChange({ direction: 'bottom', power: 0.8, angle: 270 });
    await vi.advanceTimersByTimeAsync(3_000);
    joystick.onChange({ direction: 'bottom', power: 0.05, angle: 270 });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(move).toHaveBeenCalledTimes(61);
    expect(release).toHaveBeenCalledOnce();
  });

  it('keeps repeating on replacement controls without another pointer change', async () => {
    const { controls, move, joystick } = await setup();
    joystick.onChange({ direction: 'bottom', power: 0.8, angle: 270 });
    await vi.advanceTimersByTimeAsync(3_000);
    controls.destroy();
    const replacement = new JoystickControls();
    const replacementMove = vi.fn();
    replacement.setInputs({ down: { bind: 'down', repeat: true, keyDown: replacementMove } });
    state.engine.activeKeyboardControls.set({ joystick: replacement });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(move).toHaveBeenCalledTimes(61);
    expect(replacementMove).toHaveBeenCalledTimes(600);
    expect(replacementMove.mock.lastCall?.[1]).toEqual({ power: 0.8 });
    joystick.onEnd();
    replacement.destroy();
  });
});

describe('mobile buttons', () => {
  async function setupButtons(options: any) {
    document.body.innerHTML = '<div id="root"></div>';
    const applyControl = vi.fn();
    state.engine = { activeKeyboardControls: signal({ applyControl }) };
    const buttons: Record<string, any> = {};
    const Stub = (props: any) => { buttons[props.controlName] = props; return h(Container); };
    const names = ['action', 'back', 'dash', 'heavy'];
    root = await TestBed.createComponent(Mobile, { data: signal({
      joystick: false,
      components: { buttons: Object.fromEntries(names.map((name) => [name, Stub])) },
      ...options,
    }) });
    await vi.waitFor(() => expect(Object.keys(buttons).length).toBeGreaterThan(0));
    return { buttons, applyControl };
  }
  const lift = (pointerId: number) => window.dispatchEvent(Object.assign(new Event('pointerup'), { pointerId }));

  it('releases a held button when the finger is lifted outside of it', async () => {
    const { buttons, applyControl } = await setupButtons({ buttons: { heavy: true } });
    const heavy = buttons.chargedAttack;
    heavy.pressDown({ pointerId: 7 });
    await heavy.controls.applyControl('chargedAttack', true);
    lift(3); // the thumb of the joystick
    expect(applyControl.mock.calls).toEqual([['chargedAttack', true]]);
    lift(7);
    expect(applyControl.mock.calls).toEqual([['chargedAttack', true], ['chargedAttack', false]]);
    lift(7);
    expect(applyControl).toHaveBeenCalledTimes(2);
  });

  it('releases only once when the button reports the end too', async () => {
    const { buttons, applyControl } = await setupButtons({ buttons: { dash: true } });
    const { dash } = buttons;
    dash.pressDown({ pointerId: 1 });
    await dash.controls.applyControl('dash', true);
    await dash.controls.applyControl('dash', false);
    lift(1);
    await dash.controls.applyControl('dash');
    expect(applyControl.mock.calls).toEqual([['dash', true], ['dash', false]]);
  });

  it('shows an icon in place of the letter', async () => {
    const { buttons } = await setupButtons({ buttons: { action: { icon: () => '' } } });
    expect(buttons.action.text).toBe('');
    expect(buttons.back.text).toBe('B');
  });
});
