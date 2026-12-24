const posterAt = (path: string, width: number) => `https://image.tmdb.org/t/p/w${width}${path} ${width}w`;

/** A film's poster. One without a poster gets its title, so it can still be told apart. */
export function Poster({ title, posterPath, sizes, priority }: { title: string; posterPath: string | null; sizes: string; priority?: boolean }) {
  return (
    <span className="poster">
      {posterPath ? (
        // eslint-disable-next-line @next/next/no-img-element -- TMDB already gives it at the right size
        <img
          src={`https://image.tmdb.org/t/p/w342${posterPath}`}
          srcSet={[185, 342, 500, 780].map((width) => posterAt(posterPath, width)).join(", ")}
          sizes={sizes}
          alt=""
          loading={priority ? "eager" : "lazy"}
        />
      ) : (
        <span aria-hidden="true" className="line-clamp-5 px-3 text-center font-display text-[19px] leading-tight wrap-anywhere italic">
          {title}
        </span>
      )}
    </span>
  );
}
