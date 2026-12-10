
const $ = id => document.getElementById(id);

let audioContext;
let microphone;
let stream;
let analyser;
let samples;
let frequencies;
let animation;
let running = false;

let minimum = Infinity;
let maximum = -Infinity;
let totalEnergy = 0;
let totalTime = 0;
let smoothedEnergy = null;
let lastTime = 0;
let history = [];

let weights;
let previousWeighting;

function weightingGain(f, type) {
    if (type === "Z") return 1;
    if (f <= 0) return 0;

    const f2 = f * f;
    const high = 12194 ** 2;
    const low = 20.6 ** 2;

    if (type === "A") {
        return 10 ** (2 / 20) *
            (high * f2 * f2) /
            ((f2 + low) *
            Math.sqrt((f2 + 107.7 ** 2) *
                      (f2 + 737.9 ** 2)) *
            (f2 + high));
    }

    return 10 ** (0.06 / 20) *
        (high * f2) /
        ((f2 + low) * (f2 + high));
}

function updateWeights() {
    const type = $("weighting").value;

    weights = new Float64Array(
        analyser.frequencyBinCount
    );

    for (let i = 0; i < weights.length; i++) {
        const f = i * audioContext.sampleRate /
                  analyser.fftSize;

        weights[i] = weightingGain(f, type) ** 2;
    }

    previousWeighting = type;
}

async function startMeasurement() {
    $("start").disabled = true;

    try {
        audioContext = new (
            window.AudioContext ||
            window.webkitAudioContext
        )();

        await audioContext.resume();

        stream = await navigator.mediaDevices
            .getUserMedia({
                audio: {
                    echoCancellation: false,
                    noiseSuppression: false,
                    autoGainControl: false,
                    channelCount: 1
                }
            });

        microphone =
            audioContext.createMediaStreamSource(stream);

        analyser = audioContext.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0;

        microphone.connect(analyser);

        samples = new Float32Array(analyser.fftSize);
        frequencies = new Float32Array(
            analyser.frequencyBinCount
        );

        updateWeights();
        resetMeasurement();

        running = true;
        lastTime = performance.now();

        $("stop").disabled = false;
        measure(lastTime);

    } catch (error) {
        stopMeasurement();
        $("status").textContent =
            "Microphone unavailable: " + error.message;
    }
}

function measure(now) {
    if (!running) return;

    const dt = Math.max(0, (now - lastTime) / 1000);
    lastTime = now;

    analyser.getFloatTimeDomainData(samples);
    analyser.getFloatFrequencyData(frequencies);

    if (previousWeighting !== $("weighting").value) {
        updateWeights();
        resetMeasurement();
    }

    let rawEnergy = 0;
    let peak = 0;

    for (const sample of samples) {
        rawEnergy += sample * sample;
        peak = Math.max(peak, Math.abs(sample));
    }

    rawEnergy /= samples.length;

    let weighted = 0;
    let unweighted = 0;

    for (let i = 0; i < frequencies.length; i++) {
        const power = 10 ** (frequencies[i] / 10);

        weighted += power * weights[i];
        unweighted += power;
    }

    const energy = $("weighting").value === "Z"
        ? rawEnergy
        : rawEnergy * weighted /
          Math.max(unweighted, 1e-20);

    const calibration =
        Number($("calibration").value) || 0;

    const tau = $("response").value === "fast"
        ? 0.125 : 1;

    const alpha = 1 - Math.exp(-dt / tau);

    if (smoothedEnergy === null) {
        smoothedEnergy = energy;
    } else {
        smoothedEnergy +=
            alpha * (energy - smoothedEnergy);
    }

    const db = 10 * Math.log10(
        Math.max(smoothedEnergy, 1e-12)
    ) + calibration;

    if (dt > 0 && dt < 0.25) {
        totalEnergy += energy * dt;
        totalTime += dt;
    }

    minimum = Math.min(minimum, db);
    maximum = Math.max(maximum, db);

    const leq = 10 * Math.log10(
        Math.max(totalEnergy /
        Math.max(totalTime, 1e-10), 1e-12)
    ) + calibration;

    $("decibel").textContent = db.toFixed(1);
    $("minimum").textContent = minimum.toFixed(1);
    $("maximum").textContent = maximum.toFixed(1);
    $("average").textContent = leq.toFixed(1);

    const calibrated = calibration !== 0;
    const type = $("weighting").value;

    $("unit").textContent = calibrated
        ? "dB" + type + " (est.)"
        : "dBFS (" + type + ")";

    const warning = Number($("warning").value);

    let color = "#39d98a";

    if (calibrated && db >= warning) {
        color = "#ef4444";
    } else if (calibrated && db >= warning - 10) {
        color = "#eab308";
    }

    $("decibel").style.color = color;

    $("status").textContent = peak >= 0.98
        ? "Microphone clipping — reading unreliable"
        : calibrated
        ? "Estimated sound pressure level"
        : "Uncalibrated digital sound level";

    const low = calibrated ? 30 : -90;
    const high = calibrated ? 120 : 0;

    $("level-bar").style.width =
        Math.max(0, Math.min(100,
            (db - low) / (high - low) * 100
        )) + "%";

    const scale = document.querySelectorAll(".scale span");

    (calibrated ? [30, 60, 90, 120] :
                  [-90, -60, -30, 0])
        .forEach((value, i) => {
            scale[i].textContent = value;
        });

    history.push(db);

    if (history.length > 240) {
        history.shift();
    }

    drawHistory(low, high);
    drawSpectrum();

    animation = requestAnimationFrame(measure);
}

function prepareCanvas(id) {
    const canvas = $(id);
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    canvas.width = width * ratio;
    canvas.height = height * ratio;

    const ctx = canvas.getContext("2d");
    ctx.scale(ratio, ratio);

    return { ctx, width, height };
}

function drawHistory(low, high) {
    const { ctx, width, height } =
        prepareCanvas("history");

    ctx.strokeStyle = "#293544";
    ctx.lineWidth = 1;

    for (let i = 0; i <= 4; i++) {
        const y = height * i / 4;

        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
    }

    ctx.beginPath();
    ctx.strokeStyle = "#39d98a";
    ctx.lineWidth = 2;

    history.forEach((value, i) => {
        const x = i / 239 * width;
        const y = height * (1 -
            Math.max(0, Math.min(1,
            (value - low) / (high - low))));

        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });

    ctx.stroke();
}

function drawSpectrum() {
    const { ctx, width, height } =
        prepareCanvas("spectrum");

    const bands = 40;
    const barWidth = width / bands;
    const maxFrequency = Math.min(
        20000, audioContext.sampleRate / 2
    );

    for (let i = 0; i < bands; i++) {
        const f1 = 20 *
            (maxFrequency / 20) ** (i / bands);

        const f2 = 20 *
            (maxFrequency / 20) ** ((i + 1) / bands);

        const start = Math.max(1, Math.ceil(
            f1 * analyser.fftSize /
            audioContext.sampleRate
        ));

        const end = Math.min(
            frequencies.length,
            Math.ceil(f2 * analyser.fftSize /
            audioContext.sampleRate)
        );

        let power = 0;

        for (let j = start; j < end; j++) {
            power += 10 ** (frequencies[j] / 10);
        }

        const level = 10 * Math.log10(
            Math.max(power, 1e-12)
        );

        const h = Math.max(0, Math.min(
            height - 18,
            (level + 100) / 100 * (height - 18)
        ));

        ctx.fillStyle = "#39d98a";
        ctx.fillRect(
            i * barWidth + 1,
            height - 18 - h,
            barWidth - 2,
            h
        );
    }

    ctx.fillStyle = "#8b98a9";
    ctx.font = "10px sans-serif";

    [20, 100, 1000, 10000, maxFrequency]
        .forEach(f => {
            const x = Math.log(f / 20) /
                Math.log(maxFrequency / 20) * width;

            const label = f >= 1000
                ? Math.round(f / 1000) + "k"
                : String(f);

            ctx.fillText(label,
                Math.min(x, width - 22), height - 3);
        });
}

function stopMeasurement() {
    running = false;
    cancelAnimationFrame(animation);

    if (stream) {
        stream.getTracks().forEach(
            track => track.stop()
        );
    }

    if (audioContext &&
        audioContext.state !== "closed") {
        audioContext.close();
    }

    $("start").disabled = false;
    $("stop").disabled = true;
    $("status").textContent = "Measurement stopped";
}

function resetMeasurement() {
    minimum = Infinity;
    maximum = -Infinity;
    totalEnergy = 0;
    totalTime = 0;
    smoothedEnergy = null;
    history = [];

    $("minimum").textContent = "--";
    $("maximum").textContent = "--";
    $("average").textContent = "--";
    $("decibel").textContent = "--";
    $("level-bar").style.width = "0%";

    for (const id of ["history", "spectrum"]) {
        const { ctx, width, height } =
            prepareCanvas(id);

        ctx.clearRect(0, 0, width, height);
    }
}

$("start").addEventListener("click", startMeasurement);
$("stop").addEventListener("click", stopMeasurement);
$("reset").addEventListener("click", resetMeasurement);

$("calibration").addEventListener("change", () => {
    localStorage.setItem(
        "calibration", $("calibration").value
    );

    resetMeasurement();
});

$("calibration").value =
    localStorage.getItem("calibration") || 0;

window.addEventListener("pagehide", stopMeasurement);

if ("serviceWorker" in navigator &&
    location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js")
        .catch(console.error);
}
