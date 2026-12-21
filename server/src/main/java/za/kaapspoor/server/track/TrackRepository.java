package za.kaapspoor.server.track;

import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface TrackRepository extends JpaRepository<Track, UUID> {

    List<Track> findByUserIdAndRevisionGreaterThanOrderByRevisionAsc(UUID userId, long revision, Pageable page);
}
