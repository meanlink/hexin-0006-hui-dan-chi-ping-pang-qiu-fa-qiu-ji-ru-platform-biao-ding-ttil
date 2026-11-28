import {api, pollJob} from "/ui.js";

let chosenZone;
let chosenProfile;
export const rememberZone = value => { chosenZone = value; };
export const rememberPreset = value => { chosenProfile = value; };
export const zoneChoice = zones => zones.find(row => row.code === chosenZone) || zones.find(row => row.code === "BS-NEAR") || zones[0];
export const profileChoice = profiles => profiles.find(row => row.code === chosenProfile) || profiles[0];
const post = (path, data) => api(path, {method:"POST", body:data});
const profilePath = code => "/profiles/" + encodeURIComponent(code);

export const loadZones = () => api("/zones");
export const loadProfiles = () => api("/profiles");
export const loadTrials = () => api("/observations");
export const details = code => api(profilePath(code));

export async function recommend(code, inputs) {
  const {id} = await post("/zones/" + encodeURIComponent(code) + "/suggest", inputs);
  return pollJob(id);
}

export const recordBall = (code, inputs) => post(profilePath(code) + "/trials", inputs);
export const lockPreset = code => post(profilePath(code) + "/lock", {});
export const handPreset = (code, coach) => post(profilePath(code) + "/handover", {coach});
export const retirePreset = code => post(profilePath(code) + "/retire", {});

export const loadSessions = code => api(profilePath(code) + "/sessions");
export const startSession = (code, label) => post(profilePath(code) + "/sessions", {label});
export const recordThrow = (session, ball_no, observed_x, observed_y) =>
  post("/sessions/" + encodeURIComponent(session) + "/balls", {ball_no, observed_x, observed_y});
export const confirmBalls = (session, balls) =>
  post("/sessions/" + encodeURIComponent(session) + "/confirm", {balls});

