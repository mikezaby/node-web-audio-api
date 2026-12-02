import path from 'node:path';
import fs from 'node:fs';
import { assert } from 'chai';
import {
  AudioBuffer,
  AudioBufferSourceNode,
  AudioContext,
  ConstantSourceNode,
  ConvolverNode,
  OfflineAudioContext,
} from '../index.js';

import '../js/lib/expose-gc.js';

describe('AudioBuffer', () => {

  describe(`# audioContext.createBuffer(numChannels, length, sampleRate)`, () => {
    it('should properly create audio buffer', () => {
      const audioContext = new AudioContext();
      const audioBuffer = audioContext.createBuffer(1, 100, audioContext.sampleRate);

      assert.equal(audioBuffer instanceof AudioBuffer, true);
      assert.equal(audioBuffer.numberOfChannels, 1);
      assert.equal(audioBuffer.length, 100);
      assert.equal(audioBuffer.sampleRate, audioContext.sampleRate);

      // @fixme - do not lock the process
      audioContext.close();
    });

    it('should properly fail if missing argument', () => {
      const audioContext = new AudioContext();
      assert.throws(() => {
        const audioBuffer = audioContext.createBuffer(1, 100);
      });

      audioContext.close();
    });
  });

  describe(`# new AudioBuffer(options)`, () => {
    it('should properly create audio buffer', () => {
      const audioBuffer = new AudioBuffer({
        length: 100,
        sampleRate: 48000,
      });

      assert.equal(audioBuffer instanceof AudioBuffer, true);
      assert.equal(audioBuffer.numberOfChannels, 1);
      assert.equal(audioBuffer.length, 100);
      assert.equal(audioBuffer.sampleRate, 48000);
      assert.equal(audioBuffer.duration, 100 / 48000);
    });

    it('should properly fail if missing argument', () => {
      try {
        new AudioBuffer({ length: 100 })
      } catch (err) {
        console.log(err.name, ':', err.message);
        assert.isTrue(err instanceof TypeError);
      }
    });

    it(`should have clean error type`, () => {
      try {
        new AudioBuffer(Date, 42);
      } catch (err) {
        console.log(err.name, ':', err.message);
        assert.isTrue(err instanceof TypeError);
      }
    });
  });

  describe(`# AudioBuffer::copyToChannel | AudioBuffer::copyFromChannel`, () => {
    it('should properly read from / write into channel', () => {
      const audioBuffer = new AudioBuffer({
        length: 100,
        sampleRate: 48000,
      });

      const expected = new Float32Array(100);
      expected[0] = 1;
      expected[99] = 1;

      audioBuffer.copyToChannel(expected, 0);

      const result = new Float32Array(100);
      audioBuffer.copyFromChannel(result, 0);

      assert.deepEqual(result, expected);
    });
  });

  describe(`# AudioBuffer::getChannelData`, () => {
    it('should allow to access underlying channel data', () => {
      const audioBuffer = new AudioBuffer({
        length: 100,
        sampleRate: 48000,
      });

      const channel = audioBuffer.getChannelData(0);
      channel[0] = 1;
      channel[99] = 1;

      const expected = new Float32Array(100);
      expected[0] = 1;
      expected[99] = 1;

      const result = new Float32Array(100);
      audioBuffer.copyFromChannel(result, 0);

      assert.deepEqual(result, expected);
    });
  });

  describe(`# AudioBuffer returned by other means`, () => {
    it(`OfflineAudioContext.decodeAudioData() -> AudioBuffer`, async () => {
      const pathname = path.join('examples', 'samples', 'sample.wav');
      const buffer = fs.readFileSync(pathname).buffer;
      const audioContext = new OfflineAudioContext(1, 1, 48000);
      const audioBuffer = await audioContext.decodeAudioData(buffer);

      assert.equal(audioBuffer instanceof AudioBuffer, true);
      // make sure we use the underlying native buffer
      const emptyBuffer = new Float32Array(audioBuffer.length).fill(0);
      assert.notDeepEqual(audioBuffer.getChannelData(0), emptyBuffer);
      // @fixme - do not lock the process
      audioContext.startRendering();
    });

    it(`AudioContext.decodeAudioData() -> AudioBuffer`, async () => {
      const pathname = path.join('examples', 'samples', 'sample.wav');
      const buffer = fs.readFileSync(pathname).buffer;
      const audioContext = new AudioContext();
      const audioBuffer = await audioContext.decodeAudioData(buffer);

      assert.equal(audioBuffer instanceof AudioBuffer, true);
      // make sure we use the underlying native buffer
      const emptyBuffer = new Float32Array(audioBuffer.length).fill(0);
      assert.notDeepEqual(audioBuffer.getChannelData(0), emptyBuffer);
      // @fixme - do not lock the process
      audioContext.close();
    });

    it(`OfflineAudioContext.startRendering() -> AudioBuffer`, async () => {
      const audioContext = new OfflineAudioContext(1, 1000, 48000);
      const src = audioContext.createOscillator();
      src.connect(audioContext.destination);
      src.start(0);

      const audioBuffer = await audioContext.startRendering();
      console.log(audioBuffer);
      assert.equal(audioBuffer instanceof AudioBuffer, true);
      // make sure we use the underlying native buffer
      const emptyBuffer = new Float32Array(audioBuffer.length).fill(0);
      assert.notDeepEqual(audioBuffer.getChannelData(0), emptyBuffer);
    });

    // cf. https://github.com/ircam-ismm/node-web-audio-api/issues/80
    it(`getChannelData() should keep its samples once its AudioBuffer is gone`, async () => {
      const kept = [];

      for (let i = 1; i <= 20; i++) {
        const audioContext = new OfflineAudioContext(1, 48000, 48000);
        const src = new ConstantSourceNode(audioContext, { offset: i });
        src.connect(audioContext.destination);
        src.start(0);

        const audioBuffer = await audioContext.startRendering();
        kept.push(audioBuffer.getChannelData(0));
        global.gc();
        await new Promise(resolve => setImmediate(resolve));
      }

      kept.forEach((samples, index) => {
        assert.isTrue(samples.every(sample => sample === index + 1), `render ${index + 1}`);
      });
    });

    // cf. https://webaudio.github.io/web-audio-api/#acquire-the-content
    it(`getChannelData() should not read samples its AudioBuffer gave to a node`, () => {
      const audioContext = new OfflineAudioContext(1, 128, 48000);

      for (let i = 0; i < 20; i++) {
        const audioBuffer = new AudioBuffer({ length: 1000, sampleRate: 48000 });
        const kept = audioBuffer.getChannelData(0).fill(1);
        const convolver = new ConvolverNode(audioContext, { disableNormalization: true });
        convolver.buffer = audioBuffer;
        // copies the samples the convolver shares, which it then lets go
        audioBuffer.getChannelData(0);
        convolver.buffer = null;

        for (let j = 0; j < 20; j++) {
          new AudioBuffer({ length: 1000, sampleRate: 48000 }).getChannelData(0).fill(2);
        }

        assert.isTrue(kept.length === 0 || kept.every(sample => sample === 1), `try ${i + 1} read freed samples`);
        // [spec] acquiring the content detaches the arrays
        assert.equal(kept.length, 0, `try ${i + 1}`);
      }
    });

    it(`AudioBufferSourceNode should acquire the content of its buffer on start()`, async () => {
      const audioContext = new OfflineAudioContext(1, 128, 48000);
      const audioBuffer = new AudioBuffer({ length: 128, sampleRate: 48000 });
      const before = audioBuffer.getChannelData(0);
      const src = new AudioBufferSourceNode(audioContext, { buffer: audioBuffer });
      src.connect(audioContext.destination);

      // not acquired yet: the array is still the buffer's content
      before.fill(0.5);
      assert.equal(audioBuffer.getChannelData(0)[0], 0.5);

      src.start();
      assert.equal(before.length, 0);
      // a copy: the node keeps what it acquired
      audioBuffer.getChannelData(0).fill(-1);
      audioBuffer.copyToChannel(new Float32Array(128).fill(-1), 0);

      const rendered = await audioContext.startRendering();
      assert.isTrue(rendered.getChannelData(0).every(sample => sample === 0.5));
    });
  });

  describe(`buffer attribute`, () => {
    it(`AudioBufferSourceNode`, async () => {
      const audioContext = new AudioContext();

      const pathname = path.join('examples', 'samples', 'sample.wav');
      const buffer = fs.readFileSync(pathname).buffer;
      const audioBuffer = await audioContext.decodeAudioData(buffer);

      const src = audioContext.createBufferSource();
       // should retrieve native audio buffer to native buffer source node
      src.buffer = audioBuffer;
      src.connect(audioContext.destination);

      assert.deepEqual(src.buffer, audioBuffer);

      src.start(audioContext.currentTime);
      src.stop(audioContext.currentTime + 0.1);

      await new Promise(resolve => setTimeout(resolve, 200));
      await audioContext.close();
    });

    it(`ConvolverNode`, async () => {
      const audioContext = new AudioContext();

      const pathname = path.join('examples', 'samples', 'sample.wav');
      const buffer = fs.readFileSync(pathname).buffer;
      const audioBuffer = await audioContext.decodeAudioData(buffer);

      const convolver = audioContext.createConvolver();
      convolver.buffer = audioBuffer;
      convolver.connect(audioContext.destination);

      const src = audioContext.createBufferSource();
       // should retrieve native audio buffer to native buffer source node
      src.buffer = audioBuffer;
      src.connect(convolver);

      assert.deepEqual(src.buffer, audioBuffer);

      src.start(audioContext.currentTime);
      src.stop(audioContext.currentTime + 0.1);

      await new Promise(resolve => setTimeout(resolve, 200));
      await audioContext.close();
    });
  });

  describe(`buffer in options`, () => {
    it(`AudioBufferSourceNode`, async () => {
      const audioContext = new AudioContext();

      const pathname = path.join('examples', 'samples', 'sample.wav');
      const buffer = fs.readFileSync(pathname).buffer;
      const audioBuffer = await audioContext.decodeAudioData(buffer);

      // should retrieve native audio buffer to native buffer source node
      const src = new AudioBufferSourceNode(audioContext, { buffer: audioBuffer });
      src.connect(audioContext.destination);

      assert.deepEqual(src.buffer, audioBuffer);

      src.start(audioContext.currentTime);
      src.stop(audioContext.currentTime + 0.1);

      await new Promise(resolve => setTimeout(resolve, 200));
      await audioContext.close();
    });

    it(`ConvolverNode`, async () => {
      const audioContext = new AudioContext();

      const pathname = path.join('examples', 'samples', 'sample.wav');
      const buffer = fs.readFileSync(pathname).buffer;
      const audioBuffer = await audioContext.decodeAudioData(buffer);

      const convolver = audioContext.createConvolver();
      convolver.buffer = audioBuffer;
      convolver.connect(audioContext.destination);

      const src = audioContext.createBufferSource();
       // should retrieve native audio buffer to native buffer source node
      src.buffer = audioBuffer;
      src.connect(convolver);

      assert.deepEqual(src.buffer, audioBuffer);

      src.start(audioContext.currentTime);
      src.stop(audioContext.currentTime + 0.1);

      await new Promise(resolve => setTimeout(resolve, 200));
      await audioContext.close();
    });
  });
});







