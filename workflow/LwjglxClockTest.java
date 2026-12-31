import org.lwjgl.Sys;

public final class LwjglxClockTest {
    public static void main(String[] args) throws InterruptedException {
        long start = Sys.getTime();
        long before = System.nanoTime();
        Thread.sleep(250);
        long elapsedMillis = (System.nanoTime() - before) / 1_000_000L;
        long ticks = Sys.getTime() - start;
        long resolution = Sys.getTimerResolution();
        if (resolution != 1000 || Math.abs(ticks - elapsedMillis) > 50) {
            throw new AssertionError(ticks + " ticks in " + elapsedMillis + " ms at " + resolution + " Hz");
        }
    }
}
