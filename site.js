(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  byId('year').textContent = new Date().getFullYear();

  // Play the supplied film once at 2x. Its final poster stays after completion.
  const stage = byId('intro-stage');
  const video = byId('intro-video');
  const gif = byId('intro-gif');
  const introButton = byId('intro-toggle');
  let introFinished = false;
  let gifTimer;
  function finishIntro() {
    introFinished = true;
    if (video) video.pause();
    if (gif) { clearTimeout(gifTimer); gif.removeAttribute('src'); }
    stage.classList.remove('is-playing');
    introButton.hidden = true;
  }
  if (video && !motion.matches) {
    video.loop = false;
    video.defaultPlaybackRate = 2;
    video.playbackRate = 2;
    video.muted = true;
    video.addEventListener('loadedmetadata', () => { video.playbackRate = 2; });
    video.addEventListener('playing', () => {
      if (introFinished) return;
      stage.classList.add('is-playing');
      introButton.hidden = false;
      introButton.textContent = 'Pause intro';
    });
    video.addEventListener('ended', finishIntro);
    video.addEventListener('error', finishIntro);
    video.src = video.dataset.src;
    video.play().catch(() => {
      introButton.hidden = false;
      introButton.textContent = 'Play intro';
    });
    introButton.addEventListener('click', () => {
      if (introFinished) return;
      if (video.paused) {
        video.play().catch(finishIntro);
      } else {
        video.pause();
        introButton.textContent = 'Resume intro';
      }
    });
  } else if (gif && !motion.matches) {
    gif.addEventListener('load', () => {
      stage.classList.add('is-playing');
      introButton.hidden = false;
      introButton.textContent = 'Skip intro';
      gifTimer = setTimeout(finishIntro, 30500);
    }, { once: true });
    gif.addEventListener('error', finishIntro, { once: true });
    gif.src = gif.dataset.src;
    introButton.addEventListener('click', finishIntro);
  }
  motion.addEventListener('change', event => { if (event.matches) finishIntro(); });

  // Pause the supplied 3D scene when offscreen; respect the motion preference.
  const scene = byId('crosses-frame');
  const sceneButton = byId('scene-toggle');
  let scenePaused = motion.matches;
  let sceneVisible = false;
  let sceneFailed = false;
  function updateScene() {
    if (sceneFailed) return;
    sceneButton.textContent = scenePaused ? 'PLAY SCENE' : 'PAUSE SCENE';
    sceneButton.setAttribute('aria-pressed', String(scenePaused));
    scene.contentWindow?.postMessage({ type: 'gearashi-scene', playing: !scenePaused && sceneVisible && !document.hidden }, location.origin === 'null' ? '*' : location.origin);
  }
  scene.addEventListener('load', updateScene);
  window.addEventListener('message', event => {
    if (event.source !== scene.contentWindow || event.data?.type !== 'gearashi-scene-error') return;
    sceneFailed = true;
    sceneButton.textContent = '3D UNAVAILABLE';
    sceneButton.disabled = true;
  });
  sceneButton.addEventListener('click', () => { scenePaused = !scenePaused; updateScene(); });
  motion.addEventListener('change', event => { scenePaused = event.matches; updateScene(); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => { sceneVisible = entries[0].isIntersecting; updateScene(); }, { threshold: 0.01 }).observe(scene);
  } else { sceneVisible = true; }
  updateScene();

  // Populate only real releases and projects supplied by the site owner.
  const content = window.GEARASHI_CONTENT || {};
  const safeUrl = input => {
    try { const u = new URL(input); return /^https?:$/.test(u.protocol) ? u.href : null; }
    catch { return null; }
  };
  let releaseCount = 0;
  for (const release of content.releases || []) {
    const url = safeUrl(release.url);
    if (!url || !release.title) continue;
    const a = document.createElement('a');
    a.className = 'release-link'; a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    const title = document.createElement('span'); title.textContent = release.title;
    const detail = document.createElement('span'); detail.className = 'mono'; detail.textContent = release.detail || 'LISTEN';
    a.append(title, detail); byId('release-list').append(a); releaseCount++;
  }
  if (releaseCount) {
    document.querySelector('.music-content p').textContent = 'Listen to my latest releases.';
    document.querySelector('.music-bottom span').textContent = 'LATEST RELEASES';
    document.querySelector('.music-top span:last-child').textContent = 'OUT NOW';
  }
  for (const project of content.projects || []) {
    const url = safeUrl(project.url);
    if (!url || !project.title) continue;
    const a = document.createElement('a'); a.className = 'project-link'; a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    const title = document.createElement('h3'); title.textContent = project.title;
    const description = document.createElement('p'); description.textContent = project.description || '';
    a.append(title, description); byId('extra-projects').append(a);
  }

  // Original generative ambience: slow minor/add9 pads and sparse sine notes.
  // No audio download, tracking, autoplay, or third-party service is needed.
  const audioButton = byId('sound-toggle');
  const audioLabel = byId('sound-label');
  const status = byId('audio-status');
  const volume = byId('volume');
  let context, master, synthInput, scheduler, nextChord = 0, chordIndex = 0;
  let audioPlaying = false;
  let audioBusy = false;
  const chords = [[45, 52, 59, 64], [41, 48, 55, 60], [48, 55, 59, 64], [43, 50, 57, 62]];
  const frequency = note => 440 * Math.pow(2, (note - 69) / 12);
  function makeAudio() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) throw new Error('Audio is unavailable in this browser.');
    context = new Audio();
    master = context.createGain(); master.gain.value = 0;
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -18; limiter.ratio.value = 5; limiter.attack.value = .015; limiter.release.value = .6;
    master.connect(limiter); limiter.connect(context.destination);
    synthInput = context.createBiquadFilter(); synthInput.type = 'lowpass'; synthInput.frequency.value = 1250; synthInput.Q.value = .4;
    synthInput.connect(master);
    const reverb = context.createConvolver();
    const length = Math.floor(context.sampleRate * 4);
    const impulse = context.createBuffer(2, length, context.sampleRate);
    let seed = 1977;
    for (let channel = 0; channel < 2; channel++) {
      const samples = impulse.getChannelData(channel);
      for (let i = 0; i < length; i++) {
        seed = (seed * 16807) % 2147483647;
        samples[i] = (seed / 2147483647 * 2 - 1) * Math.pow(1 - i / length, 3);
      }
    }
    reverb.buffer = impulse;
    const wet = context.createGain(); wet.gain.value = .5;
    synthInput.connect(reverb); reverb.connect(wet); wet.connect(master);
    const delay = context.createDelay(2); delay.delayTime.value = .75;
    const feedback = context.createGain(); feedback.gain.value = .23;
    const echo = context.createGain(); echo.gain.value = .16;
    synthInput.connect(delay); delay.connect(feedback); feedback.connect(delay); delay.connect(echo); echo.connect(master);
    nextChord = context.currentTime + .05;
  }
  function voice(note, start, duration, gain, type = 'sine', detune = 0, pan = 0) {
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    const panner = context.createStereoPanner ? context.createStereoPanner() : context.createGain();
    if (panner.pan) panner.pan.value = pan;
    oscillator.type = type; oscillator.frequency.value = frequency(note); oscillator.detune.value = detune;
    envelope.gain.setValueAtTime(0, start);
    envelope.gain.linearRampToValueAtTime(gain, start + Math.min(3.5, duration * .3));
    envelope.gain.setTargetAtTime(.0001, start + duration * .6, duration * .1);
    envelope.gain.linearRampToValueAtTime(0, start + duration);
    oscillator.connect(envelope); envelope.connect(panner); panner.connect(synthInput);
    oscillator.start(start); oscillator.stop(start + duration + .05);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); panner.disconnect(); };
  }
  function scheduleAudio() {
    if (nextChord < context.currentTime) nextChord = context.currentTime + .05;
    while (nextChord < context.currentTime + 15) {
      const notes = chords[chordIndex % chords.length];
      notes.forEach((note, i) => {
        voice(note, nextChord, 19, .13, 'sine', -3, (i - 1.5) * .25);
        voice(note + 12, nextChord + .15, 18.5, .025, 'triangle', 4, (1.5 - i) * .25);
      });
      for (let n = 0; n < 3; n++) voice(notes[(chordIndex + n) % notes.length] + 24, nextChord + 2 + n * 3, 5, .045, 'sine', 0, n % 2 ? -.45 : .45);
      nextChord += 12; chordIndex++;
    }
  }
  function setAudioUI() {
    audioButton.setAttribute('aria-pressed', String(audioPlaying));
    audioButton.setAttribute('aria-label', audioPlaying ? 'Turn off ambient synth music' : 'Turn on ambient synth music');
    audioLabel.textContent = audioPlaying ? 'SOUND ON' : 'SOUND OFF';
  }
  async function toggleAudio(forceOff = false) {
    if (audioBusy) return;
    audioBusy = true; audioButton.disabled = true;
    try {
      if (audioPlaying || forceOff) {
        if (context) {
          master.gain.cancelScheduledValues(context.currentTime);
          master.gain.setTargetAtTime(0, context.currentTime, .06);
          await new Promise(resolve => setTimeout(resolve, 250));
          await context.suspend();
        }
        clearInterval(scheduler); audioPlaying = false;
        status.textContent = 'Ambient music off.';
      } else {
        if (!context) makeAudio();
        await context.resume();
        scheduleAudio();
        scheduler = setInterval(scheduleAudio, 1000);
        master.gain.cancelScheduledValues(context.currentTime);
        master.gain.setTargetAtTime(Number(volume.value) / 100 * .5, context.currentTime, 1.5);
        audioPlaying = true;
        status.textContent = 'Ambient synth music on. Volume controls are in the footer.';
      }
      setAudioUI();
    } catch {
      clearInterval(scheduler);
      if (context) { try { await context.close(); } catch {} }
      context = undefined;
      audioPlaying = false; setAudioUI();
      status.textContent = 'Audio could not start. Try the sound button again.';
      audioLabel.textContent = 'RETRY SOUND';
    } finally { audioBusy = false; audioButton.disabled = false; }
  }
  audioButton.addEventListener('click', () => toggleAudio());
  volume.addEventListener('input', () => {
    byId('volume-value').textContent = volume.value + '%';
    if (context && master && audioPlaying) master.gain.setTargetAtTime(Number(volume.value) / 100 * .5, context.currentTime, .12);
  });
  document.addEventListener('visibilitychange', () => {
    updateScene();
    if (document.hidden && audioPlaying) toggleAudio(true);
    if (document.hidden && video && !video.paused) { video.pause(); introButton.textContent = 'Resume intro'; }
  });
})();
