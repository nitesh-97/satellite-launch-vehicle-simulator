import './ui/style.css';
import { SEQUENCE, STEPS, isPart, partsOf, type PartId } from './assembly';
import { assess, type Assessment } from './assess';
import { HIRAKUD } from './config/dam';
import { PAD } from './config/vehicle';
import { DEFAULT_DESIGN, decodeDesign, encodeDesign, toVehicle, type Design, type SliderKey } from './design';
import { LaunchRun } from './launchRun';
import { MissionRun } from './missionRun';
import { Assembler } from './scene/assembler';
import { LabelLayer, type Label } from './scene/labels';
import { DamScene, type DamCamera } from './scene/dam';
import type { CameraName } from './scene/launch';
import { Viewer, type Quality, type ViewName } from './scene/viewer';
import { canSatReach, runSurvey, simulateCanSat, simulateStaticTest, type Survey } from './sim';
import { sizeMotor } from './sizing';
import { Sound } from './sound';
import { TestRun } from './testRun';
import { createAssemblyPanel, type AssemblyRow } from './ui/assemblyPanel';
import { STAGES, createPanel, type StageName } from './ui/panel';
import { createDamPanel, forecast, type DamSettings } from './ui/damPanel';
import { createLaunchPanel } from './ui/launchPanel';
import { showFallback } from './ui/fallback';
import { createTools } from './ui/tools';
import { createTestPanel } from './ui/testPanel';

export interface VSLVOptions {
  /** Defaults to "low" on phones and small screens, "high" elsewhere. */
  quality?: Quality;
  /** Folder that holds `models/` and `textures/`, ending in a slash. */
  assetBase?: string;
  /** Stage to open first. A shared link takes priority. */
  startStage?: StageName;
  /** Keeps the design in the page address as `?vslv=…`, so it can be shared. Default true. */
  shareableUrl?: boolean;
}

export interface VSLVInstance {
  /** Resolves when the scene is loaded, with the names of any files that failed. */
  ready: Promise<string[]>;
  dispose(): void;
}

const URL_KEY = 'vslv';
/** Short names, so labels fit beside the parts on a phone. */
const PART_LABELS: Record<PartId, string> = {
  airframe: 'Body tube', motor: 'Motor', fins: 'Fins', avionics: 'Avionics', main: 'Main parachute', drogue: 'Drogue', payload: 'CanSat', nose: 'Nose cone',
};

/** What a screen reader says about the 3D view. */
const SCENES: Record<StageName, string> = {
  capacity: 'KSLV sounding rocket on its launch rail beside a steel truss.',
  design: 'KSLV on its launch rail, cut open to show its parts.',
  assembly: 'Rocket parts around a stand, ready to be put together.',
  test: 'Rocket motor on a horizontal test stand, away from the launch pad.',
  launch: 'KSLV on its launch rail, then in flight.',
  dam: 'Hirakud Dam in Odisha, India, and its reservoir on the Mahanadi.',
};

/** Adds the simulator to `element`, filling its width and height. */
export function mountVSLV(element: HTMLElement, options: VSLVOptions = {}): VSLVInstance {
  let current: VSLVInstance;
  const start = (resume?: Resume) => mountOnce(element, options, (state) => {
    current.dispose();
    current = start(state);
  }, resume);
  current = start();
  return { ready: current.ready, dispose: () => current.dispose() };
}

interface Resume { design: Design; stage: StageName }

function mountOnce(element: HTMLElement, options: VSLVOptions, restart: (state: Resume) => void, resume?: Resume): VSLVInstance {
  const root = document.createElement('div');
  root.className = 'vslv';
  root.innerHTML = `
    <div class="vslv-layout"><div class="vslv-canvas"></div><aside class="vslv-panel" aria-label="Rocket design"></aside></div>
    <div class="vslv-loading" role="status"><p>Preparing the launch site</p><progress max="1" value="0"></progress></div>`;
  element.append(root);
  const canvasArea = root.querySelector<HTMLElement>('.vslv-canvas')!;
  const loading = root.querySelector<HTMLElement>('.vslv-loading')!;

  const share = options.shareableUrl ?? true;
  const [linkStage, linkDesign] = (share ? new URLSearchParams(location.search).get(URL_KEY) ?? '' : '').split('.');
  let design: Design = resume?.design ?? decodeDesign(linkDesign ?? null) ?? DEFAULT_DESIGN;
  let stage: StageName = resume?.stage ?? STAGES.find((s) => s === linkStage) ?? options.startStage ?? 'capacity';
  let view: ViewName = 'site';
  let result: Assessment = assess(design);

  const small = Math.min(window.innerWidth, window.innerHeight) < 600;
  const quality = options.quality ?? (small || window.matchMedia('(pointer: coarse)').matches ? 'low' : 'high');
  let viewer: Viewer;
  try {
    viewer = new Viewer(canvasArea, toVehicle(design), quality);
  } catch (error) {
    console.warn('KSLV: could not start WebGL', error);
    showFallback(root, options.assetBase ?? import.meta.env.BASE_URL, result, toVehicle(design));
    return { ready: Promise.resolve(['webgl']), dispose: () => root.remove() };
  }
  viewer.onLost = () => {
    loading.innerHTML = '<p>Your device stopped the 3D view. Your design is safe.</p><button type="button" class="vslv-primary">Start it again</button>';
    delete loading.dataset.done;
    const again = loading.querySelector('button')!;
    again.addEventListener('click', () => restart({ design, stage }));
    again.focus({ preventScroll: true });
  };
  const sound = new Sound();
  const tools = createTools(canvasArea, root, (on) => sound.setOn(on));
  const onPageHidden = () => sound.setHidden(document.hidden);
  document.addEventListener('visibilitychange', onPageHidden);
  viewer.onVisible = (visible) => sound.setHidden(!visible || document.hidden);
  const labels = new LabelLayer(canvasArea);

  // Assembly stage
  let fitted = 0;
  let selected: AssemblyRow | null = null;
  let auto = false;
  let note = '';
  // Static test stage
  let seed = 1;
  const newRun = () => {
    const vehicle = toVehicle(design);
    return new TestRun(simulateStaticTest(vehicle, result.motor, seed));
  };
  let run = newRun();
  // Launch stage
  let launch = new LaunchRun(result.flight, result.motor.burnTime);
  // Dam stage. Its scene and survey are made on the first visit.
  const newMission = () => {
    const { flight } = result;
    const descent = flight.events.apogee === null ? null : simulateCanSat(toVehicle(design), flight.apogee);
    return new MissionRun(HIRAKUD, descent, descent ? canSatReach(flight, descent.duration) : 0);
  };
  let mission = newMission();
  let damScene: DamScene | null = null;
  let survey: Survey | null = null;
  let damCamera: DamCamera | null = null;
  const startSettings: DamSettings = {
    tab: 'silt', level: HIRAKUD.surveyLevel, year: 2000, original: false,
    inflow: HIRAKUD.inflow, outflow: HIRAKUD.outflow, day: 0, silted: true, section: 10000,
  };
  let settings = startSettings;

  let urlTimer = 0;
  const saveUrl = () => {
    if (!share) return;
    clearTimeout(urlTimer); // browsers limit how often the address may change
    urlTimer = window.setTimeout(() => {
      const url = new URL(location.href);
      url.searchParams.set(URL_KEY, `${stage}.${encodeDesign(design)}`);
      history.replaceState(history.state, '', url);
    }, 300);
  };

  const showLabels = () => {
    const list: Label[] = [];
    if (view === 'cutaway') {
      for (const { id, text, position } of viewer.rocket.partLabels) {
        list.push({
          id, side: 'left', position: position.clone().setY(position.y + PAD.aft),
          text: id === 'propellant' ? `${text}, ${result.motor.propellantMass.toFixed(2)} kg` : text,
        });
      }
    }
    if (view === 'cutaway' || view === 'balance') {
      const { length } = toVehicle(design);
      for (const [marker, name] of [['cg', 'Centre of gravity'], ['cp', 'Centre of pressure']] as const) {
        const position = viewer.rocket.group.position.clone();
        position.y += length - result[marker];
        list.push({ id: marker, marker, side: 'right', position, text: `${name}, ${result[marker].toFixed(2)} m` });
      }
    }
    if (stage === 'assembly') list.push(...assembler.labels(PART_LABELS));
    if (stage === 'test' && run.phase !== 'firing') list.push(...viewer.testStand.labels());
    if (stage === 'launch') list.push(...viewer.launch.labels(launch));
    if (stage === 'dam' && damScene) list.push(...damScene.labels());
    labels.set(list);
  };

  const render = () => {
    showPanel({ design, result, stage, view, camera: viewer.launch.camera, damCamera, cansat: mission.phase !== 'combined' && mission.phase !== 'combining' && !!mission.descent });
    if (stage === 'assembly') showAssembly({ parts: partsOf(toVehicle(design), result.motor), fitted, selected, auto, note });
    if (stage === 'test') testPanel.show(run, result);
    if (stage === 'launch') launchPanel.show(launch, result, toVehicle(design), design.target);
    if (stage === 'dam') showDam();
    showLabels();
  };
  const showDam = () => {
    if (!damScene) return;
    if (survey?.year !== settings.year) survey = runSurvey(HIRAKUD, settings.year);
    const done = mission.phase === 'combined', data = done || mission.phase === 'combining';
    const { tab } = settings;
    damScene.set({
      run: mission, survey: survey!, data,
      look: !done ? 'natural' : tab === 'depth' ? 'depth' : tab === 'silt' ? 'silt' : 'natural',
      level: !done ? HIRAKUD.surveyLevel
        : tab === 'capacity' ? Math.min(HIRAKUD.top, forecast(survey!, settings)[settings.day].level) : settings.level,
      original: done && tab === 'silt' && settings.original,
      section: done && tab === 'depth' ? settings.section : null,
      water: !done || tab === 'capacity',
    });
    damPanel.show(mission, survey!, settings);
  };
  const setDamCamera = (next: DamCamera, jump = false) => {
    damCamera = next;
    damScene?.look(next, jump);
    render();
  };
  const setView = (next: ViewName) => {
    view = next;
    viewer.setView(next);
    render();
  };
  const setDesign = (next: Design) => {
    design = next;
    result = assess(design);
    const vehicle = toVehicle(design);
    viewer.rocket.update(vehicle);
    viewer.testStand.update(vehicle);
    run = newRun(); // an earlier test no longer describes this motor
    launch = new LaunchRun(result.flight, result.motor.burnTime);
    mission = newMission();
    render();
    saveUrl();
  };

  /** The camera position that suits a stage, and how far it has got. */
  const homeView = (): ViewName => {
    if (stage === 'design') return 'cutaway';
    if (stage === 'test') return 'test';
    if (stage === 'assembly') return fitted === STEPS ? 'rocket' : SEQUENCE[fitted] === 'rail' ? 'mount' : 'assembly';
    return 'site';
  };
  const makeDam = () => new DamScene(HIRAKUD, viewer.launch.shape, quality === 'high', viewer.scene);
  // The dam is a second scene. Building it while the visitor reads the launch page avoids a wait later.
  let ahead = 0;
  const prepareDam = () => {
    if (damScene || (launch.phase !== 'checks' && launch.phase !== 'armed')) return;
    damScene = makeDam();
    viewer.prepare(damScene.scene);
  };
  const setStage = (next: StageName) => {
    stage = next;
    clearTimeout(ahead);
    if (stage === 'launch') ahead = window.setTimeout(prepareDam, 700);
    viewer.describe(SCENES[stage]);
    sound.quiet();
    if (stage === 'assembly') assembler.enter(fitted);
    else assembler.leave();
    viewer.launch.leave();
    viewer.leaveWorld();
    viewer.endFlight();
    if (mission.phase !== 'ready' && mission.phase !== 'combined') mission = newMission(); // leaving stops the landing
    if (launch.phase !== 'checks') launch = new LaunchRun(result.flight, result.motor.burnTime);
    viewer.setTestSite(stage === 'test');
    viewer.testStand.setThrust(0);
    viewer.testStand.clear();
    if (stage !== 'test' && run.phase !== 'done') run = newRun(); // leaving stops a countdown
    count.hidden = true;
    setView(homeView());
    if (stage === 'launch') {
      viewer.launch.camera = 'ground';
      viewer.launch.enter(toVehicle(design), result.flight, result.motor);
      viewer.beginFlight(() => {
        if (viewer.launch.camera !== 'free') setCamera('free');
      });
      render();
    }
    if (stage === 'dam') {
      damScene ??= makeDam();
      viewer.enterWorld(damScene.scene, () => {
        damScene!.release();
        damCamera = null;
        render();
      });
      setDamCamera(mission.phase === 'combined' ? 'above' : 'dam', true);
    }
    assembler.refresh(); // the cutaway has just changed which parts exist
    showLabels();
  };
  const setCamera = (camera: CameraName) => {
    viewer.launch.camera = camera;
    render();
  };
  const fit = () => {
    if (fitted === STEPS) return;
    fitted++;
    sound.click();
    const parts = partsOf(toVehicle(design), result.motor);
    const done = SEQUENCE[fitted - 1];
    selected = done;
    note = isPart(done) ? `${parts[done].name} fitted.`
      : done === 'release' ? 'Both openings work. The motor can go in.' : 'KSLV is on the rail. The igniter comes later, on the pad.';
    assembler.setFitted(fitted);
    const next = homeView();
    if (next === view) render();
    else setView(next);
  };

  const assembler = new Assembler(viewer.scene, canvasArea, viewer.camera, viewer.rocket, viewer.stillness, {
    onFit: fit,
    onSelect(part) { selected = part; render(); },
    onTooEarly(part) {
      const parts = partsOf(toVehicle(design), result.motor);
      const next = SEQUENCE[fitted], late = parts[part].name.toLowerCase();
      note = isPart(next) ? `Fit the ${parts[next].name.toLowerCase()} before the ${late}.` : `Test the parachute release before fitting the ${late}.`;
      render();
    },
    onAutoChange(running) { auto = running; if (stage === 'assembly') render(); },
  });

  const panel = root.querySelector<HTMLElement>('.vslv-panel')!;
  const showPanel = createPanel(panel, canvasArea, {
    onDesign(change) {
      const next = { ...design, ...change };
      setDesign('payload' in change || 'target' in change ? sizeMotor(next) : next);
    },
    onStage(next) {
      if (next === stage) return;
      setStage(next);
      saveUrl();
    },
    onView: setView,
    onSizeMotor: () => setDesign(sizeMotor(design)),
    onReset: () => setDesign(DEFAULT_DESIGN),
    onRecentre: () => setView(homeView()),
    onCamera: setCamera,
    onDamCamera: (next) => setDamCamera(next),
  });
  const showAssembly = createAssemblyPanel(panel.querySelector('section[data-for="assembly"]')!, {
    onNext() { assembler.setAuto(false); fit(); },
    onAuto: () => assembler.setAuto(!auto),
    onRestart() {
      assembler.setAuto(false);
      fitted = 0;
      selected = null;
      note = '';
      assembler.setFitted(0);
      setView(homeView());
      assembler.refresh();
      showLabels();
    },
    onSelect(row) { selected = row; render(); },
  });
  const fix = (control: SliderKey) => {
    setStage('design');
    saveUrl();
    panel.querySelector<HTMLElement>(`[data-key="${control}"]`)?.focus();
  };
  const testPanel = createTestPanel(panel.querySelector('section[data-for="test"]')!, toVehicle(design).motor.burstPressure, {
    onCheck(index, on) { run.check(index, on); render(); },
    onArm() { run.arm(); render(); },
    onStart() { run.start(); render(); },
    onHold() { run.hold(); render(); },
    onReplay() { viewer.testStand.clear(); run.replay(0.25); render(); },
    onAgain() { seed++; run = newRun(); viewer.testStand.clear(); render(); },
    onFix: fix,
  });
  const launchPanel = createLaunchPanel(panel.querySelector('section[data-for="launch"]')!, {
    onCheck(index, on) { launch.check(index, on); render(); },
    onArm() { launch.arm(); render(); },
    onStart() { viewer.launch.reset(); launch.start(); render(); },
    onAgain() { viewer.launch.reset(); launch.again(); render(); },
    onHold() { launch.hold(); render(); },
    onSpeed(speed) { launch.setSpeed(speed); render(); },
    onSkip() { launch.skip(); viewer.launch.reset(); render(); },
    onReplay() { viewer.launch.reset(); launch.replay(); render(); },
    onFix: fix,
  });
  const damPanel = createDamPanel(panel.querySelector('section[data-for="dam"]')!, HIRAKUD, {
    onStart() { mission.start(); setDamCamera('cansat', true); },
    onCombine() { mission.combine(); setDamCamera('above', true); },
    onAgain() { mission = newMission(); settings = startSettings; setDamCamera('dam', true); },
    onSettings(change) {
      settings = { ...settings, ...change };
      render();
    },
  });
  const count = document.createElement('p');
  count.className = 'vslv-count';
  count.setAttribute('role', 'timer');
  count.hidden = true;
  canvasArea.append(count);

  const tickTest = (dt: number) => {
    const before = run.phase, from = run.clock;
    run.tick(dt);
    const { phase, clock, test } = run;
    count.hidden = phase !== 'countdown' && phase !== 'firing';
    const text = phase === 'countdown' ? String(Math.ceil(-clock)) : `${Math.max(0, clock).toFixed(1)} s`;
    if (count.textContent !== text) {
      count.textContent = text;
      if (phase === 'countdown') sound.beep();
    }
    if (phase !== 'firing') sound.roar(0);
    if (phase === 'firing') {
      // Smoke in slow motion would need slow air as well, so only the flame follows the replay.
      const now = test.readings.find((r) => r.time >= clock);
      const { burstAt } = test;
      const thrust = !now || (burstAt !== null && clock > burstAt) ? 0 : now.expectedThrust;
      viewer.testStand.setThrust(thrust);
      sound.roar(Math.sqrt(thrust / 2500));
      if (burstAt !== null && from <= burstAt && clock > burstAt) {
        viewer.testStand.puff();
        sound.bang();
      }
      testPanel.draw(run);
    } else viewer.testStand.setThrust(0);
    if (phase !== before) render();
  };
  /** Sounds for the part of the flight since `from`. */
  const hearLaunch = (from: number) => {
    const { phase, clock, flight } = launch;
    if (phase !== 'flying') {
      if (from !== clock) sound.quiet();
      if (from < flight.duration && phase === 'done') sound.quiet();
      return;
    }
    const burst = flight.problems.includes('motor-burst');
    const far = viewer.launch.camera === 'ground' ? launch.telemetry().altitude : 0;
    sound.roar(!burst && clock > 0 && clock < result.motor.burnTime ? 1 / (1 + far / 260) : 0);
    const near = viewer.launch.camera !== 'ground' && launch.flies && clock < flight.duration;
    sound.wind(near ? Math.min(1, Math.abs(launch.telemetry().speed) / 60) : 0);
    const { apogee, main, landing } = flight.events;
    const passed = (time: number | null) => time !== null && from <= time && clock > time;
    if (burst && from <= 0 && clock > 0) sound.bang();
    if (passed(apogee)) sound.pop();
    if (passed(main)) sound.pop();
    if (passed(landing)) sound.thud();
  };
  const tickLaunch = (dt: number) => {
    const before = launch.phase, from = launch.clock;
    launch.tick(dt);
    const { phase, clock, flight } = launch;
    count.hidden = phase !== 'countdown' && phase !== 'flying';
    const text = phase === 'countdown' ? `T−${Math.ceil(-clock)}` : `T+${Math.min(clock, launch.flies ? flight.duration : clock).toFixed(1)} s`;
    if (count.textContent !== text) {
      count.textContent = text;
      if (phase === 'countdown') sound.beep();
    }
    hearLaunch(from);
    viewer.launch.update(launch, viewer, dt);
    if (phase !== before) render();
    else {
      launchPanel.draw(launch);
      showLabels();
    }
  };
  const tickDam = (dt: number) => {
    if (!damScene) return;
    const before = mission.phase, taken = mission.taken;
    mission.tick(dt);
    if (before === 'descending' && mission.phase === 'drifting') sound.splash();
    else if (mission.phase === 'drifting' && mission.taken !== taken && mission.taken % 3 === 1) sound.ping();
    if (mission.phase !== before) render();
    else if (before !== 'combined') damPanel.draw(mission);
    damScene.update(viewer, dt);
    showLabels();
  };
  viewer.onFrame = (dt) => {
    if (stage === 'dam') tickDam(dt);
    if (stage === 'launch') tickLaunch(dt);
    if (stage === 'test') tickTest(dt);
    if (stage === 'assembly') {
      assembler.update(dt);
      showLabels(); // parts move, so their labels do too
    }
    labels.update(viewer.camera);
  };
  setStage(stage);
  if (import.meta.env.DEV) Object.assign(window, { vslv: viewer, vslvLaunch: () => launch, vslvMission: () => mission, vslvSound: sound }); // for inspection while developing

  const ready = viewer
    .load(options.assetBase ?? import.meta.env.BASE_URL, (f) => {
      const bar = loading.querySelector('progress');
      if (bar) bar.value = f;
    })
    .then((failed) => {
      loading.dataset.done = '';
      loading.replaceChildren();
      damScene?.setShape(viewer.launch.shape);
      assembler.refresh(); // the modelled nose has replaced the simple one
      return failed;
    });

  return {
    ready,
    dispose() {
      clearTimeout(urlTimer);
      clearTimeout(ahead);
      testPanel.dispose();
      launchPanel.dispose();
      damPanel.dispose();
      damScene?.dispose();
      assembler.dispose();
      labels.dispose();
      tools.dispose();
      document.removeEventListener('visibilitychange', onPageHidden);
      viewer.onVisible = null;
      sound.dispose();
      viewer.dispose();
      root.remove();
    },
  };
}
