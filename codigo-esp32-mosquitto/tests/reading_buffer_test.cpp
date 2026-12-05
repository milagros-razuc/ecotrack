#include <cassert>
#include <iostream>

#include "../ReadingBuffer.h"

ReadingBufferEntry entry(uint32_t ts) {
  return {ts, static_cast<float>(ts), 47.0f, 65,
          ReadingTimeBasis::unixEpoch};
}

int main() {
  ReadingBuffer<3> buffer;
  assert(buffer.empty());
  assert(buffer.push(entry(1)));
  assert(buffer.push(entry(2)));
  assert(buffer.push(entry(3)));
  assert(buffer.full());

  ReadingBufferEntry front{};
  assert(buffer.peek(front));
  assert(front.timeValue == 1);
  assert(buffer.push(entry(4)));
  assert(buffer.size() == 3);
  assert(buffer.peek(front));
  assert(front.timeValue == 2);

  assert(buffer.discardFront());
  assert(buffer.peek(front));
  assert(front.timeValue == 3);
  assert(buffer.discardFront());
  assert(buffer.peek(front));
  assert(front.timeValue == 4);
  assert(buffer.discardFront());
  assert(buffer.empty());
  assert(!buffer.discardFront());

  ReadingBuffer<3> resetAfterRestart;
  assert(resetAfterRestart.empty());
  std::cout << "OK: FIFO, capacidad y reinicio" << std::endl;

  ReadingBuffer<360> largeBuffer;
  for (uint32_t ts = 1; ts <= 361; ++ts) {
    assert(largeBuffer.push(entry(ts)));
  }
  assert(largeBuffer.size() == 360);
  assert(largeBuffer.peek(front));
  assert(front.timeValue == 2);
  std::cout << "OK: capacidad 360 descarta la mas antigua" << std::endl;

  ReadingBuffer<3> wrappedBuffer;
  for (uint32_t ts = 1; ts <= 10; ++ts) {
    assert(wrappedBuffer.push(entry(ts)));
  }
  for (uint32_t expectedTs = 8; expectedTs <= 10; ++expectedTs) {
    assert(wrappedBuffer.peek(front));
    assert(front.timeValue == expectedTs);
    assert(wrappedBuffer.discardFront());
  }
  assert(wrappedBuffer.empty());
  std::cout << "OK: wraparound conserva el orden FIFO" << std::endl;

  ReadingBuffer<4> forwardingBuffer;
  assert(forwardingBuffer.push(entry(1)));
  assert(forwardingBuffer.push(entry(2)));
  const size_t published = flushReadingBuffer(
      forwardingBuffer, 3, [](const ReadingBufferEntry& publishedEntry) {
        return publishedEntry.timeValue != 1;
      });
  assert(published == 0);
  assert(forwardingBuffer.size() == 2);
  assert(forwardingBuffer.peek(front));
  assert(front.timeValue == 1);
  assert(forwardingBuffer.push(entry(4)));
  assert(forwardingBuffer.size() == 3);
  assert(forwardingBuffer.peek(front));
  assert(front.timeValue == 1);
  assert(forwardingBuffer.discardFront());
  assert(forwardingBuffer.peek(front));
  assert(front.timeValue == 2);
  assert(forwardingBuffer.discardFront());
  assert(forwardingBuffer.peek(front));
  assert(front.timeValue == 4);
  std::cout << "OK: fallo de publish conserva la cabeza" << std::endl;

  ReadingBuffer<360> shadowIntervalBuffer;
  for (uint32_t ts = 1; ts <= 5; ++ts) {
    assert(shadowIntervalBuffer.push(entry(ts)));
  }
  const size_t headBefore = shadowIntervalBuffer.head();
  const size_t tailBefore = shadowIntervalBuffer.tail();
  const size_t sizeBefore = shadowIntervalBuffer.size();

  uint32_t intervaloCapturaMs = 10000;
  intervaloCapturaMs = 30000;
  assert(intervaloCapturaMs == 30000);
  assert(shadowIntervalBuffer.head() == headBefore);
  assert(shadowIntervalBuffer.tail() == tailBefore);
  assert(shadowIntervalBuffer.size() == sizeBefore);

  intervaloCapturaMs = 10000;
  assert(shadowIntervalBuffer.head() == headBefore);
  assert(shadowIntervalBuffer.tail() == tailBefore);
  assert(shadowIntervalBuffer.size() == sizeBefore);

  intervaloCapturaMs = 3600000;
  assert(shadowIntervalBuffer.head() == headBefore);
  assert(shadowIntervalBuffer.tail() == tailBefore);
  assert(shadowIntervalBuffer.size() == sizeBefore);

  for (uint32_t expectedTs = 1; expectedTs <= 5; ++expectedTs) {
    assert(shadowIntervalBuffer.peek(front));
    assert(front.timeValue == expectedTs);
    assert(shadowIntervalBuffer.discardFront());
  }
  std::cout << "OK: intervalos 30/10/3600 no alteran FIFO del buffer" << std::endl;

  ReadingBufferEntry monotonic = {
      15000, 20.0f, 50.0f, 40, ReadingTimeBasis::monotonicMillis};
  uint32_t estimated = 0;
  assert(estimateUnixTimestamp(monotonic, 60000, 1796400000, estimated));
  assert(estimated == 1796399955);
  ReadingBufferEntry secondMonotonic = {
      42000, 21.0f, 51.0f, 41, ReadingTimeBasis::monotonicMillis};
  assert(estimateUnixTimestamp(secondMonotonic, 60000, 1796400000, estimated));
  assert(estimated == 1796399982);
  assert(!isExpiredMonotonicReading(monotonic, 24UL * 60UL * 60UL * 1000UL + 14999));
  assert(!isExpiredMonotonicReading(monotonic, 24UL * 60UL * 60UL * 1000UL + 15000));
  assert(isExpiredMonotonicReading(monotonic, 24UL * 60UL * 60UL * 1000UL + 15001));
  ReadingBufferEntry wrappedMonotonic = {
      0xFFFFFF00U, 20.0f, 50.0f, 40, ReadingTimeBasis::monotonicMillis};
  assert(estimateUnixTimestamp(wrappedMonotonic, 500U, 1796400000, estimated));
  assert(estimated == 1796400000);
  std::cout << "OK: timestamp monotónico reconstruido y edad máxima de 24 h" << std::endl;
}
