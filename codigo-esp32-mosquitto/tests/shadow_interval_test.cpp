#include <cassert>
#include <iostream>
#include <string>

#include "../ShadowInterval.h"

int main() {
  std::string clientId;
  assert(parseShadowDesiredTopic(
      "ecotrack/42/DEVICE-A/shadow/desired", "DEVICE-A", clientId));
  assert(clientId == "42");

  assert(!parseShadowDesiredTopic(
      "ecotrack/42/DEVICE-B/shadow/desired", "DEVICE-A", clientId));
  assert(!parseShadowDesiredTopic(
      "ecotrack/abc/DEVICE-A/shadow/desired", "DEVICE-A", clientId));

  ShadowDesired parsed{};
  assert(parseDesiredJson(
      "{\"key\":\"measurement_interval\",\"value\":10,\"version\":1,\"updatedAt\":\"2026-11-18T20:00:00Z\"}",
      parsed));
  assert(parsed.keyValid && parsed.valueInteger &&
         parsed.versionInteger && parsed.value == 10 && parsed.version == 1);

  assert(parseDesiredJson(
      "{\"key\":\"measurement_interval\",\"value\":3600,\"version\":2}",
      parsed));
  assert(parsed.value == 3600);

  assert(parseDesiredJson(
      "{\"key\":\"measurement_interval\",\"value\":9,\"version\":3}",
      parsed));
  assert(!isMeasurementIntervalValid(parsed.value));
  assert(parseDesiredJson(
      "{\"key\":\"measurement_interval\",\"value\":3601,\"version\":3}",
      parsed));
  assert(!isMeasurementIntervalValid(parsed.value));

  ShadowDecision decision = decideShadowDesired(30, 4, 4, 30, 3);
  assert(decision == ShadowDecision::RepeatApplied);
  decision = decideShadowDesired(30, 3, 4, 30, 3);
  assert(decision == ShadowDecision::IgnoreOld);
  decision = decideShadowDesired(30, 5, 4, 30, 3);
  assert(decision == ShadowDecision::Apply);
  decision = decideShadowDesired(9, 5, 4, 30, 3);
  assert(decision == ShadowDecision::RejectValue);

  std::cout << "OK: topic shadow, validacion y versiones" << std::endl;
}
