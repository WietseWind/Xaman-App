package libs.utils;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

/**
 * The record of the leaves of the front (FrontRecord). The values are static for the process, so each
 * test reads the values that are there first.
 */
public class FrontRecordTest {
    @Test
    public void aLeaveMovesTheCountByOneAndKeepsItsTime() {
        long[] before = FrontRecord.read();
        FrontRecord.leave(1234);
        assertArrayEquals(new long[]{before[0] + 1, 1234}, FrontRecord.read());
    }

    @Test
    public void aReadDoesNotChangeTheRecord() {
        FrontRecord.leave(50);
        long[] first = FrontRecord.read();
        assertArrayEquals(first, FrontRecord.read());
        assertArrayEquals(first, FrontRecord.read());
    }

    @Test
    public void theTimeIsTheOneOfTheLastLeave() {
        long[] before = FrontRecord.read();
        FrontRecord.leave(100);
        FrontRecord.leave(160);
        FrontRecord.leave(161);
        long[] after = FrontRecord.read();
        assertEquals(before[0] + 3, after[0]);
        assertEquals(161, after[1]);
    }

    @Test
    public void theReturnedArrayIsACopy() {
        FrontRecord.leave(7);
        long[] read = FrontRecord.read();
        read[0] = -5;
        read[1] = -5;
        assertEquals(7, FrontRecord.read()[1]);
    }

    @Test
    public void leavesFromManyThreadsAreAllCounted() throws InterruptedException {
        long before = FrontRecord.read()[0];
        Thread[] threads = new Thread[8];
        for (int i = 0; i < threads.length; i++) {
            threads[i] = new Thread(() -> {
                for (int n = 0; n < 500; n++) {
                    FrontRecord.leave(n);
                }
            });
            threads[i].start();
        }
        for (Thread thread : threads) {
            thread.join();
        }
        assertEquals(before + 8 * 500, FrontRecord.read()[0]);
    }
}
